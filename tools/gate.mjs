#!/usr/bin/env node
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { withFlock } from './lib/lock.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const MAX_DEP_CACHE_ENTRIES = 4;

function sanitizedGitEnv() {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (!k.startsWith('GIT_')) env[k] = v;
  }
  env.GIT_NO_REPLACE_OBJECTS = '1';
  env.GIT_CONFIG_GLOBAL = '/dev/null';
  env.GIT_CONFIG_SYSTEM = '/dev/null';
  env.GIT_CONFIG_NOSYSTEM = '1';
  return env;
}

function resolveRepoRoot() {
  // Support re-exec from an isolated temp directory via explicit --repo-root
  const idx = process.argv.indexOf('--repo-root');
  if (idx !== -1 && process.argv[idx + 1]) {
    return path.resolve(process.argv[idx + 1]);
  }
  return path.resolve(__dirname, '..');
}

const repoRoot = resolveRepoRoot();

function git(args, opts = {}) {
  return execFileSync('git', ['-c', 'core.quotepath=false', ...args], {
    cwd: repoRoot,
    env: sanitizedGitEnv(),
    encoding: opts.buffer ? undefined : 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
}

function resolveExecutable(name) {
  const pathDirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
  for (const dir of pathDirs) {
    const candidate = path.join(dir, name);
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      const real = fs.realpathSync(candidate);
      if (fs.statSync(real).isFile()) return real;
    } catch {
      // continue searching
    }
  }
  throw new Error(`Required host tool "${name}" not found in PATH.`);
}

function parseSemver(versionOutput) {
  const match = versionOutput.match(/(\d+)\.(\d+)(?:\.(\d+))?/);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3] ?? 0),
  };
}

function verifyAndHashHostTools(manifest) {
  const hash = createHash('sha256');
  const resolvedTools = {};

  for (const tool of manifest.requiredTools) {
    const absPath = resolveExecutable(tool.name);
    const verOut = execFileSync(absPath, tool.versionArgs, {
      encoding: 'utf8',
    }).trim();
    const semver = parseSemver(verOut);
    if (
      !semver ||
      semver.major !== tool.expectedMajor ||
      semver.minor < tool.minMinor
    ) {
      throw new Error(
        `Host tool "${tool.name}" version mismatch: got "${verOut}", expected ${tool.expectedMajor}.${tool.minMinor}+ (<${tool.expectedMajor + 1}.0).`,
      );
    }

    const binHash = createHash('sha256')
      .update(fs.readFileSync(absPath))
      .digest('hex');
    resolvedTools[tool.name] = { absPath, version: verOut, binHash };
    hash.update(`${tool.name}:${verOut}:${binHash}\n`);
  }

  return {
    digest: hash.digest('hex'),
    resolvedTools,
  };
}

function buildCuratedToolDir(resolvedTools, workDir) {
  const binDir = path.join(workDir, 'curated-bin');
  fs.mkdirSync(binDir, { recursive: true });
  for (const [name, info] of Object.entries(resolvedTools)) {
    fs.symlinkSync(info.absPath, path.join(binDir, name));
  }
  for (const helper of ['/usr/bin/env', '/bin/sh']) {
    if (fs.existsSync(helper)) {
      const target = path.join(binDir, path.basename(helper));
      if (!fs.existsSync(target)) {
        fs.symlinkSync(fs.realpathSync(helper), target);
      }
    }
  }
  return binDir;
}

const FORBIDDEN_TREE_SEGMENTS = new Set(['.git', 'node_modules']);

function exportCommittedTree(commitOid, destDir) {
  const rawList = git(['ls-tree', '-r', '-z', commitOid], { buffer: true });
  const entries = rawList
    .toString('utf8')
    .split('\0')
    .filter(Boolean);

  if (entries.length === 0) {
    throw new Error(`Commit ${commitOid} tree is empty.`);
  }

  let exportedFiles = 0;
  for (const entry of entries) {
    const tabIdx = entry.indexOf('\t');
    const meta = entry.slice(0, tabIdx).split(' ');
    const mode = meta[0];
    const type = meta[1];
    const oid = meta[2];
    const relPath = entry.slice(tabIdx + 1);

    if (mode === '160000' || type === 'commit') {
      throw new Error(`Gate refused: submodule entry "${relPath}" is unsupported.`);
    }
    if (mode === '120000') {
      throw new Error(`Gate refused: symlink entry "${relPath}" is unsupported.`);
    }
    if (type !== 'blob') {
      throw new Error(`Gate refused: unsupported git entry type "${type}" at "${relPath}".`);
    }

    const normalized = path.posix.normalize(relPath);
    if (
      normalized.startsWith('..') ||
      path.posix.isAbsolute(normalized) ||
      normalized !== relPath
    ) {
      throw new Error(`Gate refused: unsafe tree path "${relPath}".`);
    }

    const segments = normalized.split('/');
    for (const seg of segments) {
      if (FORBIDDEN_TREE_SEGMENTS.has(seg)) {
        throw new Error(
          `Gate refused: forbidden committed path segment "${seg}" in "${relPath}".`,
        );
      }
    }

    const destPath = path.join(destDir, relPath);
    const resolvedDest = path.resolve(destPath);
    if (!resolvedDest.startsWith(path.resolve(destDir) + path.sep)) {
      throw new Error(`Gate refused: escaping path "${relPath}".`);
    }

    fs.mkdirSync(path.dirname(resolvedDest), { recursive: true });
    const blob = git(['cat-file', 'blob', oid], { buffer: true });
    fs.writeFileSync(resolvedDest, blob, {
      mode: mode === '100755' ? 0o755 : 0o644,
    });
    exportedFiles += 1;
  }

  return exportedFiles;
}

function spawnAsync(cmd, args, opts) {
  return new Promise((resolve) => {
    const start = Date.now();
    const child = spawn(cmd, args, {
      cwd: opts.cwd,
      env: opts.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;

    const timer = opts.timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          try {
            child.kill('SIGKILL');
          } catch {
            // ignore
          }
        }, opts.timeoutMs)
      : null;

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      resolve({
        exitCode: timedOut ? 124 : (code ?? 1),
        timedOut,
        stdout,
        stderr,
        durationMs: Date.now() - start,
      });
    });
  });
}

function writeAtomicJson(targetPath, data) {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`);
  fs.renameSync(tmpPath, targetPath);
}

function safeUnlink(filePath) {
  try {
    fs.unlinkSync(filePath);
  } catch (err) {
    if (err && err.code !== 'ENOENT') throw err;
  }
}

function cloneNodeModules(srcDir, destDir) {
  // Prefer copy-on-write clone on Linux (preserves symlinks verbatim and isolates writes);
  // fall back to Node fs.cpSync with verbatimSymlinks: true.
  const cpRes = spawnSync('cp', ['-a', '--reflink=auto', srcDir, destDir], {
    stdio: 'ignore',
  });
  if (cpRes.status === 0) return;
  fs.rmSync(destDir, { recursive: true, force: true });
  fs.cpSync(srcDir, destDir, {
    recursive: true,
    verbatimSymlinks: true,
  });
}

async function evictDepCacheLru(storeRoot, depCacheRoot, keepKey) {
  if (!fs.existsSync(depCacheRoot)) return;
  const entries = fs
    .readdirSync(depCacheRoot)
    .filter((name) => !name.endsWith('.tmp'))
    .map((name) => {
      const full = path.join(depCacheRoot, name);
      try {
        const stat = fs.statSync(full);
        return { name, full, mtimeMs: stat.mtimeMs };
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .sort((a, b) => b.mtimeMs - a.mtimeMs);

  for (let i = MAX_DEP_CACHE_ENTRIES; i < entries.length; i++) {
    const victim = entries[i];
    if (victim.name === keepKey) continue;
    const victimLockPath = path.join(storeRoot, 'locks', `dep-${victim.name}.lock`);
    await withFlock(
      victimLockPath,
      { shared: false, nonBlocking: true },
      async () => {
        fs.rmSync(victim.full, { recursive: true, force: true });
      },
    );
  }
}

async function prepareDependencies({
  exportDir,
  storeRoot,
  depKey,
  env,
  npmCacheDir,
  useDepCache,
  resolvedTools,
}) {
  const depCacheRoot = path.join(storeRoot, 'dep-cache');
  const cachedEntryDir = path.join(depCacheRoot, depKey);
  const cachedNodeModules = path.join(cachedEntryDir, 'node_modules');
  const depLockPath = path.join(storeRoot, 'locks', `dep-${depKey}.lock`);

  // Shared non-blocking read lock on hit: clone into isolated exportDir/node_modules
  if (useDepCache && fs.existsSync(cachedNodeModules)) {
    const hitStart = Date.now();
    const locked = await withFlock(
      depLockPath,
      { shared: true, nonBlocking: true },
      async () => {
        if (!fs.existsSync(cachedNodeModules)) return false;
        cloneNodeModules(cachedNodeModules, path.join(exportDir, 'node_modules'));
        try {
          const now = new Date();
          fs.utimesSync(cachedEntryDir, now, now);
        } catch {
          // best-effort LRU touch
        }
        return true;
      },
    );
    if (locked.acquired && locked.value) {
      return { depCacheHit: true, installMs: Date.now() - hitStart };
    }
  }

  // Cold offline install verified strictly against package-lock.json
  const installRes = await spawnAsync(
    resolvedTools.npm.absPath,
    [
      'ci',
      '--offline',
      '--ignore-scripts',
      '--cache',
      npmCacheDir,
      '--no-audit',
      '--no-fund',
    ],
    { cwd: exportDir, env },
  );
  if (installRes.exitCode !== 0) {
    throw new Error(
      `Offline npm ci failed (exit ${installRes.exitCode}):\n${installRes.stderr || installRes.stdout}`,
    );
  }

  // Exclusive non-blocking publish lock (immediate skip if another worker is publishing)
  if (useDepCache) {
    await withFlock(
      depLockPath,
      { shared: false, nonBlocking: true },
      async () => {
        fs.mkdirSync(cachedEntryDir, { recursive: true });
        // Clean stale .tmp directories from any prior crashed publisher
        for (const name of fs.readdirSync(cachedEntryDir)) {
          if (name.endsWith('.tmp')) {
            fs.rmSync(path.join(cachedEntryDir, name), {
              recursive: true,
              force: true,
            });
          }
        }
        if (!fs.existsSync(cachedNodeModules)) {
          const tmpDest = `${cachedNodeModules}.${process.pid}.tmp`;
          cloneNodeModules(path.join(exportDir, 'node_modules'), tmpDest);
          fs.renameSync(tmpDest, cachedNodeModules);
        }
        await evictDepCacheLru(storeRoot, depCacheRoot, depKey);
      },
    );
  }

  return { depCacheHit: false, installMs: installRes.durationMs };
}

function tryReadJsonFile(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function parseGateArgs(rawArgs) {
  const opts = {
    noReuse: false,
    noDepCache: false,
    jsonMode: false,
    delegated: false,
    timeoutMs: null,
    commitArg: 'HEAD',
  };

  let commitSeen = false;
  for (let i = 0; i < rawArgs.length; i++) {
    const arg = rawArgs[i];
    if (arg === '--no-reuse') {
      opts.noReuse = true;
    } else if (arg === '--no-dep-cache') {
      opts.noDepCache = true;
    } else if (arg === '--json') {
      opts.jsonMode = true;
    } else if (arg === '--delegated') {
      opts.delegated = true;
    } else if (arg === '--repo-root') {
      i += 1; // already consumed in resolveRepoRoot
    } else if (arg === '--timeout' || arg.startsWith('--timeout=')) {
      const val = arg.includes('=') ? arg.slice('--timeout='.length) : rawArgs[++i];
      if (!val || !/^\d+$/.test(val)) {
        throw new Error(`Invalid --timeout value: ${String(val)}`);
      }
      opts.timeoutMs = Number(val);
    } else if (arg.startsWith('--')) {
      throw new Error(`Unknown gate flag "${arg}".`);
    } else {
      if (commitSeen) {
        throw new Error(`Unexpected extra positional argument "${arg}".`);
      }
      opts.commitArg = arg;
      commitSeen = true;
    }
  }
  opts.noDepCache = opts.noDepCache || opts.noReuse;
  return opts;
}

async function main() {
  const opts = parseGateArgs(process.argv.slice(2));
  const startWall = Date.now();

  // 1. Refuse dirty worktree (including untracked files)
  const statusOut = git(['status', '--porcelain=v1', '--untracked-files=all']);
  if (statusOut.trim().length > 0) {
    process.stderr.write(
      `[gate] REFUSED: Working tree is dirty or has untracked files. Commit or clean before gating.\n${statusOut}`,
    );
    process.exit(2);
  }

  // 2. Resolve exact commit & tree OID
  const commitOid = git(['rev-parse', '--verify', `${opts.commitArg}^{commit}`]).trim();
  const treeOid = git(['rev-parse', `${commitOid}^{tree}`]).trim();
  const gitCommonDir = path.resolve(
    repoRoot,
    git(['rev-parse', '--git-common-dir']).trim(),
  );
  const storeRoot = path.join(gitCommonDir, 'agentic-ci');

  // Read committed gate, manifest, lockfile directly from git objects
  const gateScriptRaw = git(['show', `${commitOid}:tools/gate.mjs`]);
  const lockLibRaw = git(['show', `${commitOid}:tools/lib/lock.mjs`]);

  // Ensure gating an older/different commit executes THAT commit's exact gate & lock scripts (F4/R2-2)
  const runningScriptRaw = fs.readFileSync(__filename, 'utf8');
  const runningLockRaw = fs.readFileSync(
    path.join(__dirname, 'lib/lock.mjs'),
    'utf8',
  );
  if (
    !opts.delegated &&
    (runningScriptRaw !== gateScriptRaw || runningLockRaw !== lockLibRaw)
  ) {
    const delegateDir = fs.mkdtempSync(
      path.join(os.tmpdir(), 'stadium-viz-gate-exec-'),
    );
    try {
      const delegateGate = path.join(delegateDir, 'gate.mjs');
      fs.mkdirSync(path.join(delegateDir, 'lib'), { recursive: true });
      fs.writeFileSync(delegateGate, gateScriptRaw);
      fs.writeFileSync(path.join(delegateDir, 'lib/lock.mjs'), lockLibRaw);
      const forwarded = [
        delegateGate,
        '--delegated',
        '--repo-root',
        repoRoot,
        ...(opts.noReuse ? ['--no-reuse'] : []),
        ...(opts.noDepCache && !opts.noReuse ? ['--no-dep-cache'] : []),
        ...(opts.jsonMode ? ['--json'] : []),
        ...(opts.timeoutMs !== null ? ['--timeout', String(opts.timeoutMs)] : []),
        commitOid,
      ];
      const res = spawnSync(process.execPath, forwarded, { stdio: 'inherit' });
      process.exit(res.status ?? 1);
    } finally {
      fs.rmSync(delegateDir, { recursive: true, force: true });
    }
  }

  const manifestRaw = git(['show', `${commitOid}:tools/host-tools.json`]);
  const manifest = JSON.parse(manifestRaw);
  const pkgJsonRaw = git(['show', `${commitOid}:package.json`]);
  const lockfileRaw = git(['show', `${commitOid}:package-lock.json`]);

  const defaultFileTimeoutMs = manifest.advisoryBudgets.perFileTimeoutMs;
  const perFileTimeoutMs = opts.timeoutMs ?? defaultFileTimeoutMs;
  if (perFileTimeoutMs <= 0 || perFileTimeoutMs > defaultFileTimeoutMs) {
    throw new Error(
      `--timeout must be in (0, ${defaultFileTimeoutMs}] ms (cannot raise above manifest default).`,
    );
  }

  // 3. Verify host tools & build complete Layer-1 gate key
  const { digest: hostToolDigest, resolvedTools } = verifyAndHashHostTools(manifest);
  const platformId = `${os.platform()}-${os.arch()}`;
  const depKey = createHash('sha256')
    .update(pkgJsonRaw)
    .update('\0')
    .update(lockfileRaw)
    .update('\0')
    .update(hostToolDigest)
    .update('\0')
    .update(platformId)
    .digest('hex')
    .slice(0, 32);

  const gateKey = createHash('sha256')
    .update(treeOid)
    .update('\0')
    .update(commitOid)
    .update('\0')
    .update(hostToolDigest)
    .update('\0')
    .update(platformId)
    .update('\0')
    .update(String(perFileTimeoutMs))
    .update('\0')
    .update(manifestRaw)
    .update('\0')
    .update(gateScriptRaw)
    .update('\0')
    .update(lockLibRaw)
    .digest('hex')
    .slice(0, 40);

  const passReceiptPath = path.join(storeRoot, 'gate-pass', `${gateKey}.json`);
  const failMarkerPath = path.join(storeRoot, 'gate-pass', `${gateKey}.fail.json`);
  const keyLockPath = path.join(storeRoot, 'locks', `gate-${gateKey}.lock`);

  // Layer-1 reuse check coordinated under per-key flock (F3)
  if (!opts.noReuse) {
    const reuseCheck = await withFlock(keyLockPath, { shared: true }, async () => {
      if (fs.existsSync(failMarkerPath) || !fs.existsSync(passReceiptPath)) {
        return null;
      }
      const receipt = tryReadJsonFile(passReceiptPath);
      if (!receipt) {
        return 'corrupt';
      }
      if (
        receipt.version === manifest.contractVersion &&
        receipt.gateKey === gateKey &&
        receipt.treeOid === treeOid &&
        receipt.passed === true &&
        Array.isArray(receipt.verifiedCases) &&
        receipt.verifiedCases.length > 0
      ) {
        return receipt;
      }
      return 'corrupt';
    });

    if (reuseCheck.value === 'corrupt') {
      // Discard corrupt derived receipt under exclusive lock and rebuild cold
      await withFlock(keyLockPath, { shared: false }, async () => {
        safeUnlink(passReceiptPath);
      });
    } else if (reuseCheck.value) {
      const reusedOut = { ...reuseCheck.value, reused: true };
      if (opts.jsonMode) {
        process.stdout.write(`${JSON.stringify(reusedOut, null, 2)}\n`);
      } else {
        process.stdout.write(
          `[gate] PASS (reused Layer-1 receipt ${gateKey.slice(0, 12)}, ${reuseCheck.value.verifiedCases.length} cases)\n`,
        );
      }
      process.exit(0);
    }
  }

  // Locate offline npm cache before clearing HOME
  const npmCacheDir = execFileSync(
    resolvedTools.npm.absPath,
    ['config', 'get', 'cache'],
    { encoding: 'utf8' },
  ).trim();
  if (!npmCacheDir || !fs.existsSync(npmCacheDir)) {
    throw new Error(`Offline npm cache directory not found at "${npmCacheDir}".`);
  }

  // 4. Export committed tree into isolated private temp dir
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stadium-viz-gate-'));
  const exportDir = path.join(workDir, 'tree');
  const fakeHome = path.join(workDir, 'home');
  fs.mkdirSync(exportDir, { recursive: true });
  fs.mkdirSync(fakeHome, { recursive: true });

  try {
    const exportedCount = exportCommittedTree(commitOid, exportDir);
    const curatedBin = buildCuratedToolDir(resolvedTools, workDir);
    const hermeticEnv = {
      PATH: curatedBin,
      HOME: fakeHome,
      TMPDIR: workDir,
      TZ: 'UTC',
      LC_ALL: 'C',
      NO_COLOR: '1',
      NODE_ENV: 'test',
    };

    const { depCacheHit, installMs } = await prepareDependencies({
      exportDir,
      storeRoot,
      depKey,
      env: hermeticEnv,
      npmCacheDir,
      useDepCache: !opts.noDepCache,
      resolvedTools,
    });

    const tscBin = path.join(exportDir, 'node_modules/typescript/bin/tsc');
    const viteBin = path.join(exportDir, 'node_modules/vite/bin/vite.js');
    const vitestBin = path.join(exportDir, 'node_modules/vitest/vitest.mjs');
    const nodeBin = resolvedTools.node.absPath;

    // Phase 1 (parallel): typecheck + isolated production build
    const phase1Start = Date.now();
    const [tscRes, buildRes] = await Promise.all([
      spawnAsync(nodeBin, [tscBin, '--noEmit'], {
        cwd: exportDir,
        env: hermeticEnv,
      }),
      spawnAsync(
        nodeBin,
        [viteBin, 'build', '--outDir', path.join(workDir, 'dist-out')],
        { cwd: exportDir, env: hermeticEnv },
      ),
    ]);
    const phase1Ms = Date.now() - phase1Start;

    // Phase 2: structural guards
    const phase2Start = Date.now();
    const guardsRes = await spawnAsync(
      nodeBin,
      [path.join(exportDir, 'tools/guards.mjs'), '--json'],
      { cwd: exportDir, env: hermeticEnv },
    );
    const phase2Ms = Date.now() - phase2Start;

    // Phase 3: authoritative fresh discovery + full Vitest run + case-ID reconciliation
    const phase3Start = Date.now();
    const listRes = await spawnAsync(nodeBin, [vitestBin, 'list', '--json'], {
      cwd: exportDir,
      env: hermeticEnv,
      timeoutMs: perFileTimeoutMs * 2,
    });

    let discoveredIds = [];
    if (listRes.exitCode === 0) {
      const listed = JSON.parse(listRes.stdout);
      discoveredIds = listed
        .map(
          (item) =>
            `${path.relative(exportDir, item.file).split(path.sep).join('/')}::${item.name}`,
        )
        .sort();
    }

    const discoveredFileCount = new Set(
      discoveredIds.map((id) => id.slice(0, id.indexOf('::'))),
    ).size;

    const reportPath = path.join(workDir, 'vitest-gate-report.json');
    const testRes = await spawnAsync(
      nodeBin,
      [
        vitestBin,
        'run',
        '--reporter=json',
        `--outputFile=${reportPath}`,
        '--sequence.seed=1',
        `--testTimeout=${perFileTimeoutMs}`,
        `--hookTimeout=${perFileTimeoutMs}`,
      ],
      {
        cwd: exportDir,
        env: hermeticEnv,
        timeoutMs: Math.max(
          perFileTimeoutMs * 2,
          perFileTimeoutMs * Math.max(1, discoveredFileCount) + 15000,
        ),
      },
    );
    const phase3Ms = Date.now() - phase3Start;

    const executedCases = {};
    const duplicateIds = [];
    if (fs.existsSync(reportPath)) {
      const rep = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
      for (const fileRes of rep.testResults ?? []) {
        const relFile = path
          .relative(exportDir, fileRes.name)
          .split(path.sep)
          .join('/');
        for (const a of fileRes.assertionResults ?? []) {
          const id = `${relFile}::${[...a.ancestorTitles, a.title].join(' > ')}`;
          if (Object.prototype.hasOwnProperty.call(executedCases, id)) {
            duplicateIds.push(id);
          }
          executedCases[id] = a.status;
        }
      }
    }

    const actualIds = Object.keys(executedCases).sort();
    const actualSet = new Set(actualIds);
    const expectedSet = new Set(discoveredIds);
    const missingCases = discoveredIds.filter((id) => !actualSet.has(id));
    const extraCases = actualIds.filter((id) => !expectedSet.has(id));
    const nonPassingCases = actualIds.filter(
      (id) => executedCases[id] !== 'passed',
    );

    const testsReconciled =
      listRes.exitCode === 0 &&
      testRes.exitCode === 0 &&
      !testRes.timedOut &&
      discoveredIds.length > 0 &&
      missingCases.length === 0 &&
      extraCases.length === 0 &&
      duplicateIds.length === 0 &&
      nonPassingCases.length === 0;

    const allPassed =
      tscRes.exitCode === 0 &&
      buildRes.exitCode === 0 &&
      guardsRes.exitCode === 0 &&
      testsReconciled;

    const totalWallMs = Date.now() - startWall;
    const warn80Pct =
      totalWallMs >=
      manifest.advisoryBudgets.fullGateMs * manifest.advisoryBudgets.warnRatio;

    const summary = {
      version: manifest.contractVersion,
      gateKey,
      commitOid,
      treeOid,
      platformId,
      hostToolDigest,
      perFileTimeoutMs,
      exportedFiles: exportedCount,
      depCacheHit,
      reused: false,
      passed: allPassed,
      flaky: false,
      timingsMs: {
        install: installMs,
        phase1: phase1Ms,
        phase2: phase2Ms,
        phase3: phase3Ms,
        total: totalWallMs,
      },
      advisoryWarn80Pct: warn80Pct,
      phases: {
        tscExit: tscRes.exitCode,
        buildExit: buildRes.exitCode,
        guardsExit: guardsRes.exitCode,
        vitestExit: testRes.exitCode,
        vitestTimedOut: testRes.timedOut,
        discoveredCount: discoveredIds.length,
        executedCount: actualIds.length,
        missingCases,
        extraCases,
        duplicateIds,
        nonPassingCases,
      },
      verifiedCases: allPassed ? discoveredIds : [],
    };

    // Coordinate sticky .fail / .pass / FLAKY state transitions under per-key exclusive lock (F3)
    const outcome = await withFlock(keyLockPath, { shared: false }, async () => {
      if (!allPassed) {
        writeAtomicJson(failMarkerPath, summary);
        safeUnlink(passReceiptPath);
        return 'fail';
      }

      if (fs.existsSync(failMarkerPath)) {
        summary.passed = false;
        summary.flaky = true;
        safeUnlink(passReceiptPath);
        return 'flaky';
      }

      writeAtomicJson(passReceiptPath, summary);
      return 'pass';
    });

    if (outcome.value === 'fail') {
      if (opts.jsonMode) {
        process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
      } else {
        process.stderr.write(
          `[gate] FAIL (${gateKey.slice(0, 12)}): tsc=${tscRes.exitCode} build=${buildRes.exitCode} guards=${guardsRes.exitCode} tests=${testRes.exitCode} missing=${missingCases.length} nonPassing=${nonPassingCases.length}\n`,
        );
        if (tscRes.exitCode !== 0) process.stderr.write(tscRes.stdout + tscRes.stderr);
        if (buildRes.exitCode !== 0) process.stderr.write(buildRes.stdout + buildRes.stderr);
        if (guardsRes.exitCode !== 0) process.stderr.write(guardsRes.stdout + guardsRes.stderr);
        if (testRes.exitCode !== 0) process.stderr.write(testRes.stderr);
      }
      process.exit(1);
    }

    if (outcome.value === 'flaky') {
      if (opts.jsonMode) {
        process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
      } else {
        process.stderr.write(
          `[gate] FLAKY (${gateKey.slice(0, 12)}): key previously failed and now passed — refusing pass receipt.\n`,
        );
      }
      process.exit(1);
    }

    if (opts.jsonMode) {
      process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
    } else {
      process.stdout.write(
        `[gate] PASS: commit=${commitOid.slice(0, 10)} tree=${treeOid.slice(0, 10)} | ${discoveredIds.length} case(s) reconciled, 0 failed | depCacheHit=${depCacheHit} | total=${totalWallMs} ms${warn80Pct ? ' [ADVISORY: >80% budget]' : ''}\n`,
      );
    }
    process.exit(0);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  process.stderr.write(
    `[gate] ERROR: ${err instanceof Error ? err.message : String(err)}\n`,
  );
  process.exit(1);
});
