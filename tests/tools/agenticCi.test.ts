import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildDependencyGraph,
  checkDocumentationIntegrity,
  checkModuleLayers,
  checkSuiteIntegrity,
  computeAffectedTestFiles,
  computeWorkspaceInputDigest,
  parseStaticImports,
  resolveImportTarget,
  resolveSrcLayer,
} from '../../tools/lib/graph.mjs';

function withTempWorkspace(
  files: Record<string, string>,
  fn: (dir: string) => void,
): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stadium-viz-ci-unit-'));
  try {
    for (const [rel, content] of Object.entries(files)) {
      const abs = path.join(dir, rel);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, content);
    }
    fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe('agentic-ci AST graph, guards, and digests', () => {
  it('parses ESM imports via TypeScript AST without regex-literal or string-literal bypasses', () => {
    const src = [
      "// import { ignored } from './fake';",
      "/* export * from './also-ignored'; */",
      'const regexWithCommentChars = /[/*]/;',
      "const stringContainingImport = \"import 'phantom-pkg'; export { x } from './phantom';\";",
      'export const desc = "Select from \'three\' presets";',
      "import { a } from './alpha';",
      "import 'three/webgpu';",
      "export { b } from '../beta';",
      "const mod = await import('./gamma');",
      "const url = new URL('./worker.ts?worker', import.meta.url);",
    ].join('\n');

    expect(parseStaticImports(src, 'sample.ts')).toEqual([
      '../beta',
      './alpha',
      './gamma',
      './worker.ts?worker',
      'three/webgpu',
    ]);
  });

  it('resolves relative, .js->.ts, directory index, ?worker, trailing slash, and /src/... imports', () => {
    const known = new Set([
      'src/venues/types.ts',
      'src/venues/index.ts',
      'src/acoustics/worker.ts',
      'src/ui/App.tsx',
    ]);

    expect(
      resolveImportTarget('src/venues/hall.ts', './types.js', known),
    ).toBe('src/venues/types.ts');
    expect(resolveImportTarget('src/venues/hall.ts', './', known)).toBe(
      'src/venues/index.ts',
    );
    expect(
      resolveImportTarget('src/audio/engine.ts', '../acoustics/worker.ts?worker', known),
    ).toBe('src/acoustics/worker.ts');
    expect(
      resolveImportTarget('src/venues/hall.ts', '/src/ui/App', known),
    ).toBe('src/ui/App.tsx');
  });

  it('selects transitive affected tests for leaf edits and widens on mixed diffs or tooling changes', () => {
    withTempWorkspace(
      {
        'src/venues/types.ts': 'export type X = number;',
        'src/venues/hall.ts': "import type { X } from './types'; export const n: X = 1;",
        'src/query/parser.ts': 'export const parse = () => true;',
        'tests/venues/hall.test.ts':
          "import { n } from '../../src/venues/hall'; it('a', () => expect(n).toBe(1));",
        'tests/query/parser.test.ts':
          "import { parse } from '../../src/query/parser'; it('b', () => expect(parse()).toBe(true));",
      },
      (dir) => {
        const graph = buildDependencyGraph(dir);
        const allTests = [
          'tests/query/parser.test.ts',
          'tests/venues/hall.test.ts',
        ];

        // Multi-hop transitive leaf edit: types.ts -> hall.ts -> hall.test.ts
        const leafPlan = computeAffectedTestFiles({
          changedPaths: ['src/venues/types.ts'],
          graph,
          allTestFiles: allTests,
        });
        expect(leafPlan.fallback).toBeNull();
        expect(leafPlan.selectedFiles).toEqual(['tests/venues/hall.test.ts']);
        expect(leafPlan.excludedControls).toEqual(['tests/query/parser.test.ts']);

        // Mixed diff containing an ungraphed root file must widen conservatively
        const mixedPlan = computeAffectedTestFiles({
          changedPaths: ['src/venues/types.ts', 'vitest.config.ts'],
          graph,
          allTestFiles: allTests,
        });
        expect(mixedPlan.selectedFiles).toEqual(allTests);
        expect(mixedPlan.fallback).toBe('root-config-changed:vitest.config.ts');

        // tools/lib/* edits must also widen
        const toolsLibPlan = computeAffectedTestFiles({
          changedPaths: ['tools/lib/graph.mjs'],
          graph,
          allTestFiles: allTests,
        });
        expect(toolsLibPlan.selectedFiles).toEqual(allTests);
        expect(toolsLibPlan.fallback).toBe('tooling-changed:tools/lib/graph.mjs');

        // Missing base widens
        const missingBasePlan = computeAffectedTestFiles({
          changedPaths: ['src/venues/types.ts'],
          graph,
          allTestFiles: allTests,
          baseMissing: true,
        });
        expect(missingBasePlan.selectedFiles).toEqual(allTests);
        expect(missingBasePlan.fallback).toBe('missing-base-revision');
      },
    );
  });

  it('suite integrity guard detects all skip/fails/retry forms, hidden src tests, and config retries while allowing it.each', () => {
    const itSkip = 'it' + '.skip';
    const itFails = 'it' + '.fails';
    const itSkipIf = 'it' + '.skipIf';
    const itConcSkip = 'it.concurrent' + '.skip';

    withTempWorkspace(
      {
        'vite.config.ts': 'export default { test: { retry: 2 } };',
        'src/venues/hidden.test.ts': "it('hidden', () => {});",
        'tests/each-valid.test.ts': "it.each([1, 2])('case %i', (n) => expect(n).toBeGreaterThan(0));",
        'tests/regex-bypass.test.ts': `const re = /[/*]/;\n${itSkip}('sneaky', () => {});`,
        'tests/advanced-skips.test.ts': [
          `${itFails}('expected fail', () => {});`,
          `${itSkipIf}(true)('conditional', () => {});`,
          `${itConcSkip}('chained', () => {});`,
          "it('opts', { skip: true, retry: 1 }, () => {});",
          "it('runtime', (ctx) => { ctx.skip(); });",
        ].join('\n'),
        'tests/empty.test.ts': 'export const nothing = 1;',
        'tests/disabled.test.ts.bak': "it('ignored', () => {});",
      },
      (dir) => {
        fs.symlinkSync(
          path.join(dir, 'tests/each-valid.test.ts'),
          path.join(dir, 'tests/link.test.ts'),
        );
        const result = checkSuiteIntegrity(dir);
        expect(result.ok).toBe(false);
        const rules = new Set(result.violations.map((v) => v.rule));
        expect(rules.has('no-skips-or-retries')).toBe(true);
        expect(rules.has('no-zero-case-test-file')).toBe(true);
        expect(rules.has('recognized-test-file')).toBe(true);
        expect(rules.has('no-test-symlinks')).toBe(true);
        expect(rules.has('no-hidden-src-tests')).toBe(true);
        expect(rules.has('no-config-retries-or-only')).toBe(true);

        // Confirm valid it.each file had zero violations
        expect(
          result.violations.some((v) => v.file === 'tests/each-valid.test.ts'),
        ).toBe(false);
      },
    );
  });

  it('module layer guard enforces longest-prefix layers, subpath external bans, /src/ imports, and acyclic graphs', () => {
    const rules = {
      venues: { allowedInternal: [], forbiddenExternal: ['three'] },
      'adapters/ticketing': { allowedInternal: ['venues'], forbiddenExternal: ['three'] },
      acoustics: { allowedInternal: ['venues'], forbiddenExternal: ['three'] },
      ui: { allowedInternal: ['venues', 'acoustics'], forbiddenExternal: [] },
    };

    expect(
      resolveSrcLayer('src/adapters/ticketing/mock.ts', Object.keys(rules)),
    ).toBe('adapters/ticketing');
    expect(resolveSrcLayer('src/orphan/foo.ts', Object.keys(rules))).toBeNull();

    withTempWorkspace(
      {
        'src/venues/a.ts': "import { b } from './b'; import * as THREE from 'three/webgpu'; export const a = b + (THREE ? 1 : 0);",
        'src/venues/b.ts': "import { a } from './a'; import { App } from '/src/ui/App'; export const b = a + (App ? 1 : 0);",
        'src/ui/App.tsx': 'export const App = () => null;',
        'src/orphan/x.ts': 'export const x = 1;',
      },
      (dir) => {
        const result = checkModuleLayers(dir, rules);
        expect(result.ok).toBe(false);
        const violatedRules = new Set(result.violations.map((v) => v.rule));
        expect(violatedRules.has('layer-forbidden-external')).toBe(true);
        expect(violatedRules.has('layer-direction')).toBe(true);
        expect(violatedRules.has('no-import-cycles')).toBe(true);
        expect(violatedRules.has('known-src-layer')).toBe(true);
      },
    );
  });

  it('documentation integrity guard validates headings, CommonMark fences, link containment, and anchors', () => {
    withTempWorkspace(
      {
        'README.md': [
          '# Title',
          '## Good Section',
          'Valid same-file [link](#good-section) and cross-file [doc](./OTHER.md#details "Info").',
          'Inline code `[ignored](./missing.md)` should not fail.',
          'Broken [anchor](#missing-anchor) and [escape](../../../../etc/passwd).',
          '```md',
          '~~~',
          '[ignored-in-fence](./missing.md)',
          '```',
        ].join('\n'),
        'OTHER.md': '# Other\n## Details\nOk.\n',
      },
      (dir) => {
        const result = checkDocumentationIntegrity(dir, ['README.md', 'OTHER.md']);
        expect(result.ok).toBe(false);
        const rules = new Set(result.violations.map((v) => v.rule));
        expect(rules.has('doc-valid-anchor')).toBe(true);
        expect(rules.has('doc-link-containment')).toBe(true);
        expect(rules.has('doc-valid-relative-link')).toBe(false);
        expect(rules.has('doc-closed-fences')).toBe(false);
      },
    );
  });

  it('computeWorkspaceInputDigest tracks content/mode changes and rejects symlinks', () => {
    withTempWorkspace(
      {
        'package.json': '{"name":"x"}',
        'src/venues/a.ts': 'export const a = 1;',
      },
      (dir) => {
        const d1 = computeWorkspaceInputDigest(dir);
        fs.writeFileSync(path.join(dir, 'src/venues/a.ts'), 'export const a = 2;');
        const d2 = computeWorkspaceInputDigest(dir);
        expect(d1).not.toBe(d2);

        fs.chmodSync(path.join(dir, 'src/venues/a.ts'), 0o755);
        const d3 = computeWorkspaceInputDigest(dir);
        expect(d2).not.toBe(d3);

        fs.symlinkSync(
          path.join(dir, 'src/venues/a.ts'),
          path.join(dir, 'src/venues/link.ts'),
        );
        expect(() => computeWorkspaceInputDigest(dir)).toThrow(/symlink/);
      },
    );
  });

  it('gate.mjs refuses dirty worktrees and invalid timeout raises cleanly', () => {
    const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stadium-viz-gate-dirty-'));
    try {
      execFileSync('git', ['init', '-b', 'main'], { cwd: repoDir, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repoDir });
      execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repoDir });
      fs.writeFileSync(path.join(repoDir, 'untracked.txt'), 'dirty');

      const dirtyRes = spawnSync(
        process.execPath,
        [path.resolve('tools/gate.mjs'), '--repo-root', repoDir],
        { encoding: 'utf8' },
      );
      expect(dirtyRes.status).toBe(2);
      expect(dirtyRes.stderr).toContain('REFUSED');

      // Also verify malformed --timeout fails closed immediately
      const badTimeoutRes = spawnSync(
        process.execPath,
        [path.resolve('tools/gate.mjs'), '--timeout', 'not-a-number', '--repo-root', repoDir],
        { encoding: 'utf8' },
      );
      expect(badTimeoutRes.status).toBe(1);
      expect(badTimeoutRes.stderr).toContain('Invalid --timeout');
    } finally {
      fs.rmSync(repoDir, { recursive: true, force: true });
    }
  });
});
