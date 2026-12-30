import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

export function toPosixPath(p) {
  return p.split(path.sep).join('/');
}

function getScriptKind(filePath) {
  if (filePath.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (filePath.endsWith('.jsx')) return ts.ScriptKind.JSX;
  if (filePath.endsWith('.js') || filePath.endsWith('.mjs') || filePath.endsWith('.cjs')) {
    return ts.ScriptKind.JS;
  }
  return ts.ScriptKind.TS;
}

function parseSourceFile(source, filePath = 'input.ts') {
  return ts.createSourceFile(
    filePath,
    source,
    ts.ScriptTarget.Latest,
    true,
    getScriptKind(filePath),
  );
}

/**
 * Extracts static ESM imports, re-exports, dynamic import('...'), and
 * `new URL('...', import.meta.url)` specifiers using TypeScript's AST parser.
 */
export function parseStaticImports(source, filePath = 'input.ts') {
  const sf = parseSourceFile(source, filePath);
  const specifiers = new Set();

  const visit = (node) => {
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteralLike(node.moduleSpecifier)
    ) {
      specifiers.add(node.moduleSpecifier.text);
    } else if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      ts.isStringLiteralLike(node.moduleSpecifier)
    ) {
      specifiers.add(node.moduleSpecifier.text);
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length >= 1 &&
      ts.isStringLiteralLike(node.arguments[0])
    ) {
      specifiers.add(node.arguments[0].text);
    } else if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteralLike(node.argument.literal)
    ) {
      specifiers.add(node.argument.literal.text);
    } else if (
      ts.isNewExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'URL' &&
      node.arguments &&
      node.arguments.length >= 2 &&
      ts.isStringLiteralLike(node.arguments[0]) &&
      isImportMetaUrl(node.arguments[1])
    ) {
      specifiers.add(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  };

  visit(sf);
  return [...specifiers].sort();
}

function isImportMetaUrl(node) {
  return (
    ts.isPropertyAccessExpression(node) &&
    node.name.text === 'url' &&
    ts.isMetaProperty(node.expression) &&
    node.expression.keywordToken === ts.SyntaxKind.ImportKeyword &&
    node.expression.name.text === 'meta'
  );
}

export function walkFiles(rootDir, relSubDir, opts = {}) {
  const base = path.join(rootDir, relSubDir);
  if (!fs.existsSync(base)) return [];

  const results = [];
  const visit = (absDir) => {
    const entries = fs.readdirSync(absDir).sort();
    for (const name of entries) {
      const absPath = path.join(absDir, name);
      const stat = fs.lstatSync(absPath);
      const relPath = toPosixPath(path.relative(rootDir, absPath));
      if (stat.isSymbolicLink()) {
        if (opts.includeSymlinks) {
          results.push({ relPath, isSymlink: true, isFile: false });
        }
        continue;
      }
      if (stat.isDirectory()) {
        visit(absPath);
      } else if (stat.isFile()) {
        results.push({ relPath, isSymlink: false, isFile: true });
      }
    }
  };
  visit(base);
  return results;
}

export function resolveImportTarget(fromRelPosix, specifier, knownFileSet) {
  // Strip Vite query/hash suffixes like ?worker, ?raw, ?url
  const stripped = specifier.replace(/[?#].*$/, '');
  if (!stripped) return null;

  let rawJoined;
  if (stripped.startsWith('.')) {
    const fromDir = path.posix.dirname(fromRelPosix);
    rawJoined = path.posix.normalize(path.posix.join(fromDir, stripped));
  } else if (stripped.startsWith('/')) {
    rawJoined = path.posix.normalize(stripped.slice(1));
  } else {
    return null;
  }

  // Strip trailing slash (e.g., "./" or "../dir/") cleanly
  if (rawJoined.endsWith('/') && rawJoined.length > 1) {
    rawJoined = rawJoined.slice(0, -1);
  }
  if (rawJoined === '.') {
    rawJoined = '';
  }

  const candidates = [];
  if (rawJoined) {
    candidates.push(rawJoined);
    if (rawJoined.endsWith('.js') || rawJoined.endsWith('.mjs')) {
      const stem = rawJoined.slice(0, rawJoined.lastIndexOf('.'));
      candidates.push(`${stem}.ts`, `${stem}.tsx`, `${stem}.mts`, `${stem}.mjs`);
    }
    candidates.push(
      `${rawJoined}.ts`,
      `${rawJoined}.tsx`,
      `${rawJoined}.mts`,
      `${rawJoined}.mjs`,
      `${rawJoined}.js`,
      `${rawJoined}/index.ts`,
      `${rawJoined}/index.tsx`,
      `${rawJoined}/index.mts`,
      `${rawJoined}/index.mjs`,
      `${rawJoined}/index.js`,
    );
  } else {
    candidates.push('index.ts', 'index.tsx', 'index.mts', 'index.mjs', 'index.js');
  }

  for (const candidate of candidates) {
    if (knownFileSet.has(candidate)) {
      return candidate;
    }
  }
  return null;
}

export function buildDependencyGraph(rootDir) {
  const codeRoots = ['src', 'tests', 'tools'];
  const allFiles = [];
  for (const sub of codeRoots) {
    for (const entry of walkFiles(rootDir, sub)) {
      if (/\.(?:ts|tsx|mts|js|mjs)$/.test(entry.relPath)) {
        allFiles.push(entry.relPath);
      }
    }
  }
  allFiles.sort();
  const knownFileSet = new Set(allFiles);

  const forward = new Map();
  const reverse = new Map();
  const rawImports = new Map();

  for (const f of allFiles) {
    forward.set(f, new Set());
    reverse.set(f, new Set());
    rawImports.set(f, []);
  }

  for (const f of allFiles) {
    const content = fs.readFileSync(path.join(rootDir, f), 'utf8');
    const specs = parseStaticImports(content, f);
    rawImports.set(f, specs);
    for (const spec of specs) {
      const target = resolveImportTarget(f, spec, knownFileSet);
      if (target) {
        forward.get(f).add(target);
        reverse.get(target).add(f);
      }
    }
  }

  return {
    files: allFiles,
    forward,
    reverse,
    rawImports,
  };
}

const WIDENING_FILES = new Set([
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'vite.config.ts',
  'vitest.config.ts',
  'vitest.config.mjs',
  'vitest.config.js',
  'index.html',
]);

export function computeAffectedTestFiles({
  changedPaths,
  graph,
  allTestFiles,
  baseMissing = false,
}) {
  const sortedTests = [...allTestFiles].sort();
  const testSet = new Set(sortedTests);

  if (baseMissing) {
    return {
      selectedFiles: sortedTests,
      reasons: Object.fromEntries(
        sortedTests.map((t) => [t, 'fallback: missing or unresolvable base revision']),
      ),
      excludedControls: [],
      fallback: 'missing-base-revision',
    };
  }

  const normalizedChanges = [...new Set(changedPaths.map(toPosixPath))].sort();
  if (normalizedChanges.length === 0) {
    return {
      selectedFiles: sortedTests,
      reasons: Object.fromEntries(
        sortedTests.map((t) => [t, 'fallback: no changed paths detected against base']),
      ),
      excludedControls: [],
      fallback: 'empty-diff-widened',
    };
  }

  // Conservative widening triggers checked across ALL changed paths (including mixed diffs)
  for (const p of normalizedChanges) {
    if (WIDENING_FILES.has(p)) {
      return {
        selectedFiles: sortedTests,
        reasons: Object.fromEntries(
          sortedTests.map((t) => [t, `fallback: root configuration changed (${p})`]),
        ),
        excludedControls: [],
        fallback: `root-config-changed:${p}`,
      };
    }
    if (p.startsWith('tools/')) {
      return {
        selectedFiles: sortedTests,
        reasons: Object.fromEntries(
          sortedTests.map((t) => [t, `fallback: runner or gate tool changed (${p})`]),
        ),
        excludedControls: [],
        fallback: `tooling-changed:${p}`,
      };
    }
    if (p.startsWith('tests/') && !p.endsWith('.test.ts')) {
      return {
        selectedFiles: sortedTests,
        reasons: Object.fromEntries(
          sortedTests.map((t) => [t, `fallback: shared test fixture/helper changed (${p})`]),
        ),
        excludedControls: [],
        fallback: `shared-test-helper-changed:${p}`,
      };
    }
    if (!graph.forward.has(p)) {
      return {
        selectedFiles: sortedTests,
        reasons: Object.fromEntries(
          sortedTests.map((t) => [t, `fallback: ungraphed or deleted input changed (${p})`]),
        ),
        excludedControls: [],
        fallback: `ungraphed-path:${p}`,
      };
    }
  }

  // Reverse BFS from each changed node in the dependency graph
  const selectedReasons = new Map();
  for (const changed of normalizedChanges) {
    const queue = [{ node: changed, trail: [changed] }];
    const visited = new Set([changed]);

    while (queue.length > 0) {
      const current = queue.shift();
      if (testSet.has(current.node)) {
        const reason =
          current.trail.length === 1
            ? `test file modified directly (${changed})`
            : `depends on ${current.trail.slice().reverse().join(' -> ')}`;
        if (!selectedReasons.has(current.node)) {
          selectedReasons.set(current.node, reason);
        }
      }
      const parents = graph.reverse.get(current.node);
      if (!parents) continue;
      for (const parent of [...parents].sort()) {
        if (!visited.has(parent)) {
          visited.add(parent);
          queue.push({ node: parent, trail: [...current.trail, parent] });
        }
      }
    }
  }

  const selectedFiles = [...selectedReasons.keys()].sort();
  if (selectedFiles.length === 0) {
    return {
      selectedFiles: sortedTests,
      reasons: Object.fromEntries(
        sortedTests.map((t) => [
          t,
          `fallback: no direct test consumer mapped for [${normalizedChanges.join(', ')}]`,
        ]),
      ),
      excludedControls: [],
      fallback: 'no-direct-test-consumer',
    };
  }

  const selectedSet = new Set(selectedFiles);
  const excludedControls = sortedTests.filter((t) => !selectedSet.has(t));

  return {
    selectedFiles,
    reasons: Object.fromEntries(
      selectedFiles.map((t) => [t, selectedReasons.get(t)]),
    ),
    excludedControls,
    fallback: null,
  };
}

const TEST_ROOT_NAMES = new Set(['it', 'test', 'describe', 'suite']);
const TEST_CASE_ROOTS = new Set(['it', 'test']);
const LEGACY_FORBIDDEN_CALLS = new Set([
  'xit',
  'xtest',
  'xdescribe',
  'fit',
  'fdescribe',
]);
const FORBIDDEN_CHAIN_PROPS = new Set([
  'skip',
  'todo',
  'only',
  'fails',
  'skipIf',
  'runIf',
]);
const FORBIDDEN_OPTION_KEYS = new Set([
  'skip',
  'only',
  'todo',
  'fails',
  'retry',
]);

function extractCalleeChain(expr) {
  const props = [];
  let cur = expr;
  while (true) {
    if (ts.isPropertyAccessExpression(cur)) {
      props.unshift(cur.name.text);
      cur = cur.expression;
    } else if (ts.isCallExpression(cur)) {
      // Handle chained curried calls like it.each([...])(...) or it.skipIf(cond)(...)
      cur = cur.expression;
    } else if (ts.isTaggedTemplateExpression(cur)) {
      // Handle tagged template calls like it.skip.each`...`(...)
      cur = cur.tag;
    } else {
      break;
    }
  }
  const root = ts.isIdentifier(cur) ? cur.text : null;
  return { root, props };
}

function inspectTestFileAst(relPath, content) {
  const sf = parseSourceFile(content, relPath);
  const violations = [];
  let caseCount = 0;

  const inspectObjectOptions = (arg) => {
    if (!ts.isObjectLiteralExpression(arg)) return;
    for (const prop of arg.properties) {
      if (
        ts.isPropertyAssignment(prop) ||
        ts.isShorthandPropertyAssignment(prop)
      ) {
        const key = ts.isIdentifier(prop.name)
          ? prop.name.text
          : ts.isStringLiteral(prop.name)
            ? prop.name.text
            : null;
        if (key && FORBIDDEN_OPTION_KEYS.has(key)) {
          violations.push({
            rule: 'no-skips-or-retries',
            file: relPath,
            message: `Forbidden Vitest test option "${key}" detected.`,
          });
        }
      }
    }
  };

  const visit = (node, insideTestCallback) => {
    if (ts.isCallExpression(node)) {
      const { root, props } = extractCalleeChain(node.expression);

      if (root && LEGACY_FORBIDDEN_CALLS.has(root)) {
        violations.push({
          rule: 'no-skips-or-retries',
          file: relPath,
          message: `Forbidden test modifier "${root}" detected.`,
        });
      }

      if (root && TEST_ROOT_NAMES.has(root)) {
        for (const p of props) {
          if (FORBIDDEN_CHAIN_PROPS.has(p)) {
            violations.push({
              rule: 'no-skips-or-retries',
              file: relPath,
              message: `Forbidden Vitest modifier "${root}.${props.join('.')}" detected.`,
            });
          }
        }
        // Only count top-level case invocations (not the inner curried call of it.each([...]))
        if (
          TEST_CASE_ROOTS.has(root) &&
          !(ts.isCallExpression(node.parent) && node.parent.expression === node)
        ) {
          caseCount += 1;
        }
        for (const arg of node.arguments) {
          inspectObjectOptions(arg);
        }
      }

      // Detect runtime ctx.skip() inside a test callback
      if (
        insideTestCallback &&
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === 'skip'
      ) {
        violations.push({
          rule: 'no-skips-or-retries',
          file: relPath,
          message: 'Runtime context ".skip()" call inside test body is forbidden.',
        });
      }

      // Traverse children; mark function arguments to it/test as insideTestCallback
      const isTestCaseCall = root !== null && TEST_CASE_ROOTS.has(root);
      ts.forEachChild(node, (child) => {
        const nextInside =
          insideTestCallback ||
          (isTestCaseCall &&
            (ts.isArrowFunction(child) || ts.isFunctionExpression(child)));
        visit(child, nextInside);
      });
      return;
    }

    ts.forEachChild(node, (child) => visit(child, insideTestCallback));
  };

  visit(sf, false);

  if (caseCount === 0) {
    violations.push({
      rule: 'no-zero-case-test-file',
      file: relPath,
      message: 'Test file defines zero it()/test() cases.',
    });
  }

  return violations;
}

function inspectVitestConfigRetry(rootDir) {
  const violations = [];
  const configCandidates = [
    'vite.config.ts',
    'vitest.config.ts',
    'vitest.config.mjs',
    'vitest.config.js',
  ];

  for (const rel of configCandidates) {
    const abs = path.join(rootDir, rel);
    if (!fs.existsSync(abs)) continue;
    const sf = parseSourceFile(fs.readFileSync(abs, 'utf8'), rel);

    const visit = (node) => {
      if (
        ts.isPropertyAssignment(node) &&
        ts.isIdentifier(node.name) &&
        node.name.text === 'test' &&
        ts.isObjectLiteralExpression(node.initializer)
      ) {
        for (const prop of node.initializer.properties) {
          if (
            ts.isPropertyAssignment(prop) ||
            ts.isShorthandPropertyAssignment(prop)
          ) {
            const key = ts.isIdentifier(prop.name)
              ? prop.name.text
              : ts.isStringLiteral(prop.name)
                ? prop.name.text
                : null;
            if (key === 'retry' || key === 'allowOnly') {
              violations.push({
                rule: 'no-config-retries-or-only',
                file: rel,
                message: `Forbidden Vitest config option "test.${key}" detected.`,
              });
            }
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return violations;
}

export function checkSuiteIntegrity(rootDir) {
  const violations = [];
  const entries = walkFiles(rootDir, 'tests', { includeSymlinks: true });

  if (entries.length === 0) {
    violations.push({
      rule: 'suite-non-empty',
      file: 'tests/',
      message: 'Test directory contains zero files.',
    });
    return { ok: false, violations, testFileCount: 0 };
  }

  // Reject hidden test/spec files living inside src/ outside Vitest's tests/ include glob
  for (const srcEntry of walkFiles(rootDir, 'src', { includeSymlinks: true })) {
    if (/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(srcEntry.relPath)) {
      violations.push({
        rule: 'no-hidden-src-tests',
        file: srcEntry.relPath,
        message: 'Test file under src/ is excluded by Vitest include config; move under tests/.',
      });
    }
  }

  violations.push(...inspectVitestConfigRetry(rootDir));

  let testFileCount = 0;
  for (const entry of entries) {
    if (entry.isSymlink) {
      violations.push({
        rule: 'no-test-symlinks',
        file: entry.relPath,
        message: 'Symlinks are forbidden under tests/.',
      });
      continue;
    }

    if (!entry.relPath.endsWith('.test.ts')) {
      violations.push({
        rule: 'recognized-test-file',
        file: entry.relPath,
        message:
          'Unrecognized or disabled file in tests/ (must end with .test.ts).',
      });
      continue;
    }

    testFileCount += 1;
    const raw = fs.readFileSync(path.join(rootDir, entry.relPath), 'utf8');
    violations.push(...inspectTestFileAst(entry.relPath, raw));
  }

  return {
    ok: violations.length === 0,
    violations,
    testFileCount,
  };
}

export function resolveSrcLayer(relPath, knownLayers) {
  if (!relPath.startsWith('src/')) return null;
  const rest = relPath.slice('src/'.length);
  if (rest === 'main.tsx' || rest === 'vite-env.d.ts') return 'ui';

  const sortedLayers = [...knownLayers].sort((a, b) => b.length - a.length);
  for (const layer of sortedLayers) {
    if (rest === layer || rest.startsWith(`${layer}/`)) {
      return layer;
    }
  }
  return null;
}

function getExternalPackageName(specifier) {
  const clean = specifier.replace(/[?#].*$/, '');
  if (!clean || clean.startsWith('.') || clean.startsWith('/')) return null;
  if (clean.startsWith('node:')) return clean;
  if (clean.startsWith('@')) {
    const parts = clean.split('/');
    return parts.slice(0, 2).join('/');
  }
  return clean.split('/')[0];
}

export function checkModuleLayers(rootDir, layerRules) {
  const violations = [];
  const graph = buildDependencyGraph(rootDir);
  const layerNames = Object.keys(layerRules);
  const srcFiles = graph.files.filter((f) => f.startsWith('src/'));

  for (const file of srcFiles) {
    const fromLayer = resolveSrcLayer(file, layerNames);
    if (!fromLayer) {
      violations.push({
        rule: 'known-src-layer',
        file,
        message: `Source file is outside declared architectural layers (${layerNames.join(', ')}).`,
      });
      continue;
    }

    const rule = layerRules[fromLayer];
    const allowedSet = new Set([fromLayer, ...rule.allowedInternal]);
    const forbiddenExternalSet = new Set(rule.forbiddenExternal);

    for (const spec of graph.rawImports.get(file) ?? []) {
      const extPkg = getExternalPackageName(spec);
      if (extPkg && forbiddenExternalSet.has(extPkg)) {
        violations.push({
          rule: 'layer-forbidden-external',
          file,
          message: `Layer "${fromLayer}" must not import forbidden package "${extPkg}" (specifier "${spec}").`,
        });
      }
    }

    for (const target of graph.forward.get(file) ?? []) {
      if (!target.startsWith('src/')) {
        violations.push({
          rule: 'src-no-outside-import',
          file,
          message: `Source file must not import outside src/ ("${target}").`,
        });
        continue;
      }
      const targetLayer = resolveSrcLayer(target, layerNames);
      if (targetLayer && !allowedSet.has(targetLayer)) {
        violations.push({
          rule: 'layer-direction',
          file,
          message: `Layer "${fromLayer}" must not import from layer "${targetLayer}" (${target}).`,
        });
      }
    }
  }

  // Cycle detection across src/ files (3-color DFS)
  const color = new Map();
  const stack = [];
  const reportedCycles = new Set();

  const dfs = (node) => {
    color.set(node, 1);
    stack.push(node);
    const deps = [...(graph.forward.get(node) ?? [])]
      .filter((d) => d.startsWith('src/'))
      .sort();
    for (const dep of deps) {
      const c = color.get(dep) ?? 0;
      if (c === 1) {
        const idx = stack.indexOf(dep);
        const cycle = [...stack.slice(idx), dep].join(' -> ');
        if (!reportedCycles.has(cycle)) {
          reportedCycles.add(cycle);
          violations.push({
            rule: 'no-import-cycles',
            file: node,
            message: `Circular module import detected: ${cycle}`,
          });
        }
      } else if (c === 0) {
        dfs(dep);
      }
    }
    stack.pop();
    color.set(node, 2);
  };

  for (const file of srcFiles) {
    if ((color.get(file) ?? 0) === 0) {
      dfs(file);
    }
  }

  return {
    ok: violations.length === 0,
    violations,
    checkedFiles: srcFiles.length,
  };
}

function slugifyGitHubHeading(text) {
  return text
    .trim()
    .toLowerCase()
    .replace(/`+/g, '')
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s+/g, '-');
}

function parseMarkdownStructure(content) {
  const lines = content.split(/\r?\n/);
  const proseLines = [];
  const anchors = new Set();
  const anchorCounts = new Map();

  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;

  for (const line of lines) {
    if (!inFence) {
      const open = line.match(/^\s{0,3}(`{3,}|~{3,})(.*)$/);
      if (open) {
        const char = open[1][0];
        const rest = open[2] ?? '';
        // Backtick info strings cannot contain backticks in CommonMark
        if (!(char === '`' && rest.includes('`'))) {
          inFence = true;
          fenceChar = char;
          fenceLen = open[1].length;
          continue;
        }
      }
      proseLines.push(line);

      const heading = line.match(/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/);
      if (heading) {
        const base = slugifyGitHubHeading(heading[1]);
        if (base) {
          const seen = anchorCounts.get(base) ?? 0;
          anchorCounts.set(base, seen + 1);
          anchors.add(seen === 0 ? base : `${base}-${seen}`);
        }
      }
    } else {
      const close = line.match(/^\s{0,3}(`{3,}|~{3,})\s*$/);
      if (close && close[1][0] === fenceChar && close[1].length >= fenceLen) {
        inFence = false;
        fenceChar = '';
        fenceLen = 0;
      }
    }
  }

  return {
    unclosedFence: inFence,
    proseLines,
    anchors,
  };
}

function stripInlineCodeSpans(line) {
  // Remove CommonMark backtick inline code spans so `[x](./fake)` inside code is ignored
  return line.replace(/(`+)([\s\S]*?)\1/g, '');
}

export function checkDocumentationIntegrity(rootDir, docPaths) {
  const violations = [];
  const rootAbs = path.resolve(rootDir);
  const anchorCache = new Map();

  const getAnchorsForFile = (absPath) => {
    if (anchorCache.has(absPath)) return anchorCache.get(absPath);
    const parsed = parseMarkdownStructure(fs.readFileSync(absPath, 'utf8'));
    anchorCache.set(absPath, parsed.anchors);
    return parsed.anchors;
  };

  for (const relDoc of docPaths) {
    const absDoc = path.join(rootAbs, relDoc);
    if (!fs.existsSync(absDoc)) {
      violations.push({
        rule: 'doc-exists',
        file: relDoc,
        message: 'Declared documentation file is missing.',
      });
      continue;
    }

    const content = fs.readFileSync(absDoc, 'utf8');
    const parsed = parseMarkdownStructure(content);
    anchorCache.set(absDoc, parsed.anchors);

    const firstNonEmpty = content
      .split(/\r?\n/)
      .find((l) => l.trim().length > 0);
    if (!firstNonEmpty || !firstNonEmpty.startsWith('# ')) {
      violations.push({
        rule: 'doc-opening-h1',
        file: relDoc,
        message: 'Documentation must open with a top-level "# " heading.',
      });
    }

    if (parsed.unclosedFence) {
      violations.push({
        rule: 'doc-closed-fences',
        file: relDoc,
        message: 'Unclosed fenced code block detected.',
      });
    }

    const docDir = path.dirname(absDoc);
    const linkRe = /!?\[[^\]]*\]\(([^)]+)\)/g;

    for (const rawLine of parsed.proseLines) {
      const line = stripInlineCodeSpans(rawLine);
      let match;
      while ((match = linkRe.exec(line)) !== null) {
        let rawTarget = match[1].trim();
        // Strip optional title: [text](path "Title") or [text](path 'Title')
        rawTarget = rawTarget.replace(/\s+(?:"[^"]*"|'[^']*')\s*$/, '').trim();
        if (rawTarget.startsWith('<') && rawTarget.endsWith('>')) {
          rawTarget = rawTarget.slice(1, -1).trim();
        }
        if (!rawTarget || /^(?:https?|mailto|file):/i.test(rawTarget)) {
          continue;
        }

        const hashIdx = rawTarget.indexOf('#');
        const targetRel = hashIdx === -1 ? rawTarget : rawTarget.slice(0, hashIdx);
        const anchor = hashIdx === -1 ? '' : rawTarget.slice(hashIdx + 1);

        if (!targetRel && anchor) {
          if (!parsed.anchors.has(anchor)) {
            violations.push({
              rule: 'doc-valid-anchor',
              file: relDoc,
              message: `Broken heading anchor "#${anchor}".`,
            });
          }
          continue;
        }

        const resolved = path.resolve(docDir, targetRel);
        if (resolved !== rootAbs && !resolved.startsWith(rootAbs + path.sep)) {
          violations.push({
            rule: 'doc-link-containment',
            file: relDoc,
            message: `Relative link "${rawTarget}" escapes repository root.`,
          });
          continue;
        }

        if (!fs.existsSync(resolved)) {
          violations.push({
            rule: 'doc-valid-relative-link',
            file: relDoc,
            message: `Broken relative link target "${rawTarget}".`,
          });
          continue;
        }

        if (anchor && resolved.endsWith('.md')) {
          const targetAnchors = getAnchorsForFile(resolved);
          if (!targetAnchors.has(anchor)) {
            violations.push({
              rule: 'doc-valid-anchor',
              file: relDoc,
              message: `Broken cross-document anchor "${rawTarget}".`,
            });
          }
        }
      }
    }
  }

  return {
    ok: violations.length === 0,
    violations,
    checkedDocs: docPaths.length,
  };
}

export function computeWorkspaceInputDigest(rootDir, extraFiles = []) {
  const hash = createHash('sha256');
  const candidates = new Set([
    'package.json',
    'package-lock.json',
    'tsconfig.json',
    'vite.config.ts',
    'vitest.config.ts',
    'vitest.config.mjs',
    'vitest.config.js',
    'index.html',
    'README.md',
    'GEMINI.md',
    ...extraFiles,
  ]);

  // Include root .env* files if present
  for (const name of fs.readdirSync(rootDir).sort()) {
    if (name.startsWith('.env')) {
      candidates.add(name);
    }
  }

  for (const sub of ['src', 'tests', 'tools', 'public']) {
    for (const entry of walkFiles(rootDir, sub, { includeSymlinks: true })) {
      if (entry.isSymlink) {
        throw new Error(
          `Input digest refused: symlink detected at "${entry.relPath}".`,
        );
      }
      candidates.add(entry.relPath);
    }
  }

  const sorted = [...candidates].sort();

  for (const rel of sorted) {
    const abs = path.join(rootDir, rel);
    let stat;
    try {
      stat = fs.lstatSync(abs);
    } catch (err) {
      if (err && err.code === 'ENOENT') continue;
      throw err;
    }
    if (stat.isSymbolicLink()) {
      throw new Error(`Input digest refused: symlink detected at "${rel}".`);
    }
    if (!stat.isFile()) continue;
    hash.update(rel);
    hash.update('\0');
    hash.update(String(stat.mode & 0o777));
    hash.update('\0');
    hash.update(fs.readFileSync(abs));
    hash.update('\0');
  }

  return hash.digest('hex');
}
