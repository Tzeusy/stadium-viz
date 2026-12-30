#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildDependencyGraph,
  computeAffectedTestFiles,
  computeWorkspaceInputDigest,
  toPosixPath,
} from './lib/graph.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const manifest = JSON.parse(
  fs.readFileSync(path.join(rootDir, 'tools/host-tools.json'), 'utf8'),
);

const VITEST_BIN = path.join(rootDir, 'node_modules/vitest/vitest.mjs');
const DEFAULT_FILE_TIMEOUT_MS = manifest.advisoryBudgets.perFileTimeoutMs;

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

function deterministicRunnerEnv() {
  return {
    ...process.env,
    TZ: 'UTC',
    LC_ALL: 'C',
    NO_COLOR: '1',
    NODE_ENV: 'test',
  };
}

function shellSingleQuote(str) {
  return `'${str.replace(/'/g, "'\\''")}'`;
}

function stripAnsi(str) {
  return str.replace(/\x1B\[[0-9;]*[a-zA-Z]/g, '');
}

function runGit(args, allowFailure = false) {
  const res = spawnSync('git', ['-c', 'core.quotepath=false', ...args], {
    cwd: rootDir,
    env: sanitizedGitEnv(),
    encoding: 'utf8',
  });
  if (res.status !== 0 && !allowFailure) {
    throw new Error(`git ${args.join(' ')} failed: ${res.stderr.trim()}`);
  }
  return {
    ok: res.status === 0,
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? '',
  };
}

function normalizeCaseId(absFile, fullTitle) {
  const rel = toPosixPath(path.relative(rootDir, absFile));
  return `${rel}::${fullTitle}`;
}

function discoverCases() {
  const res = spawnSync(process.execPath, [VITEST_BIN, 'list', '--json'], {
    cwd: rootDir,
    env: deterministicRunnerEnv(),
    encoding: 'utf8',
  });
  if (res.status !== 0) {
    throw new Error(`Vitest discovery failed:\n${res.stderr || res.stdout}`);
  }
  const parsed = JSON.parse(res.stdout);
  const cases = parsed.map((item) => normalizeCaseId(item.file, item.name));
  cases.sort();
  return cases;
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function firstNonEmptyFailureLine(failureMessages) {
  if (!Array.isArray(failureMessages)) return 'failed';
  for (const raw of failureMessages) {
    if (typeof raw !== 'string') continue;
    const cleaned = stripAnsi(raw);
    for (const line of cleaned.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed.length > 0) return trimmed.slice(0, 240);
    }
  }
  return 'failed';
}

function runVitestCases({
  files,
  caseIdFilter = null,
  seed = 1,
  perFileTimeoutMs = DEFAULT_FILE_TIMEOUT_MS,
}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stadium-viz-test-'));
  const reportFile = path.join(tmpDir, 'vitest-report.json');
  const fileSet = new Set(files.map(toPosixPath));

  const args = [
    VITEST_BIN,
    'run',
    ...files,
    '--reporter=json',
    `--outputFile=${reportFile}`,
    `--sequence.seed=${seed}`,
    `--testTimeout=${perFileTimeoutMs}`,
    `--hookTimeout=${perFileTimeoutMs}`,
  ];

  if (caseIdFilter) {
    const sep = caseIdFilter.indexOf('::');
    const titleWithArrows = caseIdFilter.slice(sep + 2);
    // Match both suite/case separator (" ") and literal " > " inside test titles
    const regexBody = escapeRegExp(titleWithArrows).replace(
      / > /g,
      '(?: | > )',
    );
    args.push('-t', `^${regexBody}$`);
  }

  const startMs = Date.now();
  const proc = spawnSync(process.execPath, args, {
    cwd: rootDir,
    env: deterministicRunnerEnv(),
    encoding: 'utf8',
    timeout: Math.max(perFileTimeoutMs, perFileTimeoutMs * Math.max(1, files.length) + 15000),
  });
  const wallMs = Date.now() - startMs;

  let report = null;
  if (fs.existsSync(reportFile)) {
    report = JSON.parse(fs.readFileSync(reportFile, 'utf8'));
  }
  fs.rmSync(tmpDir, { recursive: true, force: true });

  const caseResults = {};
  const fileStats = [];
  const duplicates = [];

  if (report && Array.isArray(report.testResults)) {
    for (const fileResult of report.testResults) {
      const relFile = toPosixPath(path.relative(rootDir, fileResult.name));
      if (!fileSet.has(relFile)) {
        // Guard against Vitest positional substring filter pulling in unintended files
        continue;
      }
      fileStats.push({
        file: relFile,
        durationMs: Math.max(
          0,
          Math.round(fileResult.endTime - fileResult.startTime),
        ),
        status: fileResult.status,
        caseCount: fileResult.assertionResults.length,
      });

      for (const assertion of fileResult.assertionResults) {
        const fullTitle = [...assertion.ancestorTitles, assertion.title].join(
          ' > ',
        );
        const id = `${relFile}::${fullTitle}`;
        if (caseIdFilter && assertion.status === 'skipped' && id !== caseIdFilter) {
          continue;
        }
        if (Object.prototype.hasOwnProperty.call(caseResults, id)) {
          duplicates.push(id);
        }
        const status =
          assertion.status === 'passed'
            ? 'pass'
            : assertion.status === 'failed'
              ? 'fail'
              : assertion.status;
        const effect =
          status === 'pass'
            ? 'ok'
            : firstNonEmptyFailureLine(assertion.failureMessages);
        caseResults[id] = [status, effect];
      }
    }
  }

  return {
    exitCode: proc.error ? 1 : (proc.status ?? 1),
    timedOut: proc.error?.code === 'ETIMEDOUT',
    wallMs,
    caseResults,
    fileStats,
    duplicates,
    rawStdout: proc.stdout ?? '',
    rawStderr: proc.stderr ?? '',
  };
}

function reconcileExecution(expectedIds, execution) {
  const expectedSet = new Set(expectedIds);
  const actualIds = Object.keys(execution.caseResults).sort();
  const actualSet = new Set(actualIds);

  const missing = expectedIds.filter((id) => !actualSet.has(id));
  const extra = actualIds.filter((id) => !expectedSet.has(id));
  const skipped = actualIds.filter(
    (id) =>
      execution.caseResults[id][0] !== 'pass' &&
      execution.caseResults[id][0] !== 'fail',
  );
  const failed = actualIds.filter(
    (id) => execution.caseResults[id][0] === 'fail',
  );

  const reconciled =
    !execution.timedOut &&
    expectedIds.length > 0 &&
    missing.length === 0 &&
    extra.length === 0 &&
    skipped.length === 0 &&
    execution.duplicates.length === 0;

  return {
    reconciled,
    passed: reconciled && failed.length === 0 && execution.exitCode === 0,
    timedOut: execution.timedOut,
    missing,
    extra,
    skipped,
    duplicates: execution.duplicates,
    failed,
  };
}

function resolveChangedPaths(baseRev) {
  const hasHead = runGit(['rev-parse', '--verify', 'HEAD'], true).ok;
  let resolvedBase = baseRev ?? null;

  if (resolvedBase) {
    const valid = runGit(['rev-parse', '--verify', resolvedBase], true);
    if (!valid.ok) {
      return { base: resolvedBase, baseMissing: true, changedPaths: [] };
    }
    resolvedBase = valid.stdout.trim();
  } else if (hasHead) {
    resolvedBase = runGit(['rev-parse', 'HEAD']).stdout.trim();
  } else {
    return { base: null, baseMissing: true, changedPaths: [] };
  }

  const changed = new Set();

  // NUL-delimited diff including old & new paths on renames/copies
  const diff = runGit([
    'diff',
    '--name-status',
    '-M',
    '--no-color',
    '--no-ext-diff',
    '-z',
    resolvedBase,
  ]);
  const tokens = diff.stdout.split('\0').filter((t) => t.length > 0);
  for (let i = 0; i < tokens.length; ) {
    const status = tokens[i++];
    if (!status) break;
    if (status.startsWith('R') || status.startsWith('C')) {
      const oldPath = tokens[i++];
      const newPath = tokens[i++];
      if (oldPath) changed.add(toPosixPath(oldPath));
      if (newPath) changed.add(toPosixPath(newPath));
    } else {
      const p = tokens[i++];
      if (p) changed.add(toPosixPath(p));
    }
  }

  // Untracked non-ignored files (NUL-delimited)
  const untracked = runGit([
    'ls-files',
    '--others',
    '--exclude-standard',
    '-z',
  ]);
  for (const p of untracked.stdout.split('\0')) {
    if (p) changed.add(toPosixPath(p));
  }

  return {
    base: resolvedBase,
    baseMissing: false,
    changedPaths: [...changed].sort(),
  };
}

function parseCliArgs(rawArgs, { booleanFlags, valueFlags, allowPositional = false }) {
  const flags = {};
  const positionals = [];

  for (let i = 0; i < rawArgs.length; i++) {
    const arg = rawArgs[i];
    if (!arg.startsWith('--')) {
      if (!allowPositional) {
        throw new Error(`Unexpected positional argument "${arg}".`);
      }
      positionals.push(arg);
      continue;
    }

    const eqIdx = arg.indexOf('=');
    const flagName = eqIdx === -1 ? arg : arg.slice(0, eqIdx);

    if (booleanFlags.has(flagName)) {
      if (eqIdx !== -1) {
        throw new Error(`Boolean flag "${flagName}" does not take a value.`);
      }
      flags[flagName] = true;
      continue;
    }

    if (valueFlags.has(flagName)) {
      let value;
      if (eqIdx !== -1) {
        value = arg.slice(eqIdx + 1);
      } else {
        const next = rawArgs[i + 1];
        if (next === undefined || next.startsWith('--')) {
          throw new Error(`Flag "${flagName}" requires a non-empty value.`);
        }
        value = next;
        i += 1;
      }
      if (value.trim().length === 0) {
        throw new Error(`Flag "${flagName}" cannot be empty.`);
      }
      flags[flagName] = value;
      continue;
    }

    throw new Error(`Unknown flag "${flagName}".`);
  }

  return { flags, positionals };
}

function parseSeedFlag(flags) {
  if (!Object.hasOwn(flags, '--seed')) {
    return { seed: 1, explicit: false };
  }
  const raw = flags['--seed'];
  if (!/^\d+$/.test(raw)) {
    throw new Error(`Invalid --seed value "${raw}" (must be a non-negative integer).`);
  }
  const n = Number(raw);
  if (!Number.isSafeInteger(n)) {
    throw new Error(`Invalid --seed value "${raw}".`);
  }
  return { seed: n, explicit: true };
}

function parseTimeoutFlag(flags) {
  if (!Object.hasOwn(flags, '--timeout')) {
    return DEFAULT_FILE_TIMEOUT_MS;
  }
  const raw = flags['--timeout'];
  if (!/^\d+$/.test(raw)) {
    throw new Error(`Invalid --timeout value "${raw}".`);
  }
  const ms = Number(raw);
  if (ms <= 0 || ms > DEFAULT_FILE_TIMEOUT_MS) {
    throw new Error(
      `--timeout must be in (0, ${DEFAULT_FILE_TIMEOUT_MS}] ms (cannot raise above manifest default).`,
    );
  }
  return ms;
}

function buildAffectedPlan(baseRev, seed) {
  const inventory = discoverCases();
  const inputs = computeWorkspaceInputDigest(rootDir);
  const allTestFiles = [
    ...new Set(inventory.map((id) => id.slice(0, id.indexOf('::')))),
  ].sort();

  const { base, baseMissing, changedPaths } = resolveChangedPaths(baseRev);
  const graph = buildDependencyGraph(rootDir);
  const filePlan = computeAffectedTestFiles({
    changedPaths,
    graph,
    allTestFiles,
    baseMissing,
  });

  const selectedFileSet = new Set(filePlan.selectedFiles);
  const selected = {};
  const excludedControls = [];

  for (const caseId of inventory) {
    const file = caseId.slice(0, caseId.indexOf('::'));
    if (selectedFileSet.has(file)) {
      selected[caseId] = filePlan.reasons[file];
    } else {
      excludedControls.push(caseId);
    }
  }

  return {
    version: manifest.contractVersion,
    inputs,
    seed,
    base,
    changedPaths,
    scope: 'affected',
    selected,
    selectedFiles: filePlan.selectedFiles,
    excludedControls,
    fallback: filePlan.fallback,
    estimated_ms: null,
  };
}

function toDiscoveryProjection(payload) {
  return {
    version: payload.version,
    inputs: payload.inputs,
    seed: payload.seed,
    inventory: payload.inventory,
  };
}

function toPlanProjection(plan) {
  return {
    version: plan.version,
    inputs: plan.inputs,
    seed: plan.seed,
    scope: plan.scope,
    selected: plan.selected,
    fallback: plan.fallback,
    estimated_ms: plan.estimated_ms,
  };
}

function toReceiptProjection(receipt) {
  return {
    version: receipt.version,
    inputs: receipt.inputs,
    seed: receipt.seed,
    run: receipt.run,
    scope: receipt.scope,
    mode: receipt.mode,
    cases: receipt.cases,
  };
}

function validateReceiptRecord(record, caseId) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    throw new Error('Malformed receipt: expected JSON object.');
  }
  if (record.version !== manifest.contractVersion) {
    throw new Error(`Unsupported receipt version ${String(record.version)}.`);
  }
  if (typeof record.inputs !== 'string' || record.inputs.trim().length === 0) {
    throw new Error('Malformed receipt: missing string "inputs" digest.');
  }
  if (
    typeof record.seed !== 'number' ||
    !Number.isInteger(record.seed) ||
    record.seed < 0
  ) {
    throw new Error(`Malformed receipt: invalid integer seed ${String(record.seed)}.`);
  }
  if (
    !record.cases ||
    typeof record.cases !== 'object' ||
    Array.isArray(record.cases)
  ) {
    throw new Error('Malformed receipt: missing "cases" object.');
  }
  if (!Object.hasOwn(record.cases, caseId)) {
    throw new Error(`Case "${caseId}" not present in receipt.`);
  }
  const row = record.cases[caseId];
  if (
    !Array.isArray(row) ||
    row.length !== 2 ||
    (row[0] !== 'pass' && row[0] !== 'fail') ||
    typeof row[1] !== 'string' ||
    row[1].trim().length === 0
  ) {
    throw new Error(`Malformed receipt case row for "${caseId}".`);
  }
}

function main() {
  const args = process.argv.slice(2);
  const command = args[0];
  const rest = args.slice(1);

  try {
    if (command === 'discover') {
      const { flags } = parseCliArgs(rest, {
        booleanFlags: new Set(['--json', '--projection']),
        valueFlags: new Set(['--seed']),
      });
      const { seed } = parseSeedFlag(flags);
      const inventory = discoverCases();
      const inputs = computeWorkspaceInputDigest(rootDir);
      const payload = {
        version: manifest.contractVersion,
        inputs,
        seed,
        operations: [
          'discover [--seed N] [--json] [--projection]',
          'plan --affected [--base REV] [--seed N] [--json] [--projection]',
          'case --id <ID> [--seed N] [--timeout MS] [--receipt PATH] [--json] [--projection]',
          'affected [--base REV] [--plan PATH] [--seed N] [--timeout MS] [--receipt PATH] [--json] [--projection]',
          'replay <RECEIPT> --case <ID> [--seed N] [--timeout MS] [--json] [--projection]',
          'profile [--seed N] [--timeout MS] [--json]',
        ],
        tiers: ['unit'],
        variants: ['node'],
        inventory,
      };
      if (flags['--projection']) {
        process.stdout.write(`${JSON.stringify(toDiscoveryProjection(payload), null, 2)}\n`);
      } else if (flags['--json']) {
        process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
      } else {
        process.stdout.write(
          `Discovered ${inventory.length} test case(s) (inputs=${inputs.slice(0, 12)}):\n`,
        );
        for (const id of inventory) process.stdout.write(`  - ${id}\n`);
      }
      return;
    }

    if (command === 'plan') {
      const { flags } = parseCliArgs(rest, {
        booleanFlags: new Set(['--affected', '--json', '--projection']),
        valueFlags: new Set(['--base', '--seed']),
      });
      const { seed } = parseSeedFlag(flags);
      const plan = buildAffectedPlan(flags['--base'] ?? null, seed);
      if (flags['--projection']) {
        process.stdout.write(`${JSON.stringify(toPlanProjection(plan), null, 2)}\n`);
      } else if (flags['--json']) {
        process.stdout.write(`${JSON.stringify(plan, null, 2)}\n`);
      } else {
        process.stdout.write(
          `Plan (scope=${plan.scope}, base=${plan.base ?? 'none'}, fallback=${plan.fallback ?? 'none'}):\n`,
        );
        process.stdout.write(
          `  Changed (${plan.changedPaths.length}): ${plan.changedPaths.join(', ') || '(none)'}\n`,
        );
        process.stdout.write(
          `  Selected (${Object.keys(plan.selected).length} cases across ${plan.selectedFiles.length} files), Excluded (${plan.excludedControls.length} cases)\n`,
        );
      }
      return;
    }

    if (command === 'case') {
      const { flags } = parseCliArgs(rest, {
        booleanFlags: new Set(['--json', '--projection']),
        valueFlags: new Set(['--id', '--seed', '--receipt', '--timeout']),
      });
      const caseId = flags['--id'];
      if (!caseId || !caseId.includes('::')) {
        throw new Error('--id <relFile::fullTitle> is required.');
      }
      const { seed } = parseSeedFlag(flags);
      const perFileTimeoutMs = parseTimeoutFlag(flags);

      const inventory = discoverCases();
      if (!inventory.includes(caseId)) {
        throw new Error(
          `Case ID not found in authoritative discovery: "${caseId}"`,
        );
      }

      const inputs = computeWorkspaceInputDigest(rootDir);
      const relFile = caseId.slice(0, caseId.indexOf('::'));
      const execution = runVitestCases({
        files: [relFile],
        caseIdFilter: caseId,
        seed,
        perFileTimeoutMs,
      });
      const rec = reconcileExecution([caseId], execution);
      const receipt = {
        version: manifest.contractVersion,
        inputs,
        seed,
        run: randomUUID(),
        scope: 'focused',
        mode: 'cold',
        cases: execution.caseResults,
        reconciliation: rec,
      };

      const outputObj = flags['--projection']
        ? toReceiptProjection(receipt)
        : receipt;

      if (flags['--receipt']) {
        fs.writeFileSync(
          flags['--receipt'],
          `${JSON.stringify(outputObj, null, 2)}\n`,
        );
      }

      if (flags['--projection'] || flags['--json']) {
        process.stdout.write(`${JSON.stringify(outputObj, null, 2)}\n`);
      } else {
        process.stdout.write(
          `Case ${caseId}: ${rec.passed ? 'PASS' : 'FAIL'} (${execution.wallMs} ms)\n`,
        );
        if (!rec.passed) {
          process.stderr.write(
            `Replay: node tools/test-cli.mjs case --id ${shellSingleQuote(caseId)} --seed ${seed}\n`,
          );
        }
      }
      process.exit(rec.passed ? 0 : 1);
    }

    if (command === 'affected') {
      const { flags } = parseCliArgs(rest, {
        booleanFlags: new Set(['--json', '--projection']),
        valueFlags: new Set(['--base', '--plan', '--seed', '--receipt', '--timeout']),
      });
      const { seed, explicit: explicitSeed } = parseSeedFlag(flags);
      const perFileTimeoutMs = parseTimeoutFlag(flags);

      let plan;
      if (flags['--plan']) {
        if (!fs.existsSync(flags['--plan'])) {
          throw new Error(`Plan file not found: "${flags['--plan']}".`);
        }
        const supplied = JSON.parse(fs.readFileSync(flags['--plan'], 'utf8'));
        if (supplied.version !== manifest.contractVersion) {
          throw new Error(`Unsupported plan version ${String(supplied.version)}.`);
        }
        const planSeed =
          typeof supplied.seed === 'number' && Number.isInteger(supplied.seed)
            ? supplied.seed
            : null;
        if (planSeed === null || planSeed < 0) {
          throw new Error('Supplied plan has invalid seed.');
        }
        if (explicitSeed && seed !== planSeed) {
          throw new Error(
            `Refused: --seed ${seed} differs from supplied plan seed ${planSeed}.`,
          );
        }
        const freshPlan = buildAffectedPlan(
          flags['--base'] ?? supplied.base ?? null,
          planSeed,
        );
        if (supplied.inputs !== freshPlan.inputs) {
          throw new Error(
            `Refused: supplied plan is stale (plan inputs=${String(supplied.inputs).slice(0, 12)}, current=${freshPlan.inputs.slice(0, 12)}).`,
          );
        }
        const suppliedIds = Object.keys(supplied.selected ?? {}).sort();
        const freshIds = Object.keys(freshPlan.selected).sort();
        if (JSON.stringify(suppliedIds) !== JSON.stringify(freshIds)) {
          throw new Error(
            'Refused: supplied plan selection disagrees with current dependency discovery.',
          );
        }
        plan = freshPlan;
      } else {
        plan = buildAffectedPlan(flags['--base'] ?? null, seed);
      }

      const expectedIds = Object.keys(plan.selected).sort();
      const execution = runVitestCases({
        files: plan.selectedFiles,
        seed: plan.seed,
        perFileTimeoutMs,
      });

      const postInputs = computeWorkspaceInputDigest(rootDir);
      if (postInputs !== plan.inputs) {
        throw new Error(
          'Workspace inputs mutated during execution; refusing result.',
        );
      }

      const rec = reconcileExecution(expectedIds, execution);
      const receipt = {
        version: manifest.contractVersion,
        inputs: plan.inputs,
        seed: plan.seed,
        run: randomUUID(),
        scope: 'affected',
        mode: 'cold',
        base: plan.base,
        fallback: plan.fallback,
        cases: execution.caseResults,
        reconciliation: rec,
      };

      const outputObj = flags['--projection']
        ? toReceiptProjection(receipt)
        : receipt;

      if (flags['--receipt']) {
        fs.writeFileSync(
          flags['--receipt'],
          `${JSON.stringify(outputObj, null, 2)}\n`,
        );
      }

      if (flags['--projection'] || flags['--json']) {
        process.stdout.write(`${JSON.stringify(outputObj, null, 2)}\n`);
      } else {
        process.stdout.write(
          `Affected run: ${expectedIds.length} planned, ${Object.keys(execution.caseResults).length} executed, ${rec.failed.length} failed (${execution.wallMs} ms, fallback=${plan.fallback ?? 'none'})\n`,
        );
        for (const failId of rec.failed) {
          process.stderr.write(
            `  FAIL ${failId}\n  Replay: node tools/test-cli.mjs case --id ${shellSingleQuote(failId)} --seed ${plan.seed}\n`,
          );
        }
      }
      process.exit(rec.passed ? 0 : 1);
    }

    if (command === 'replay') {
      const { flags, positionals } = parseCliArgs(rest, {
        booleanFlags: new Set(['--json', '--projection']),
        valueFlags: new Set(['--case', '--seed', '--timeout']),
        allowPositional: true,
      });
      const receiptPath = positionals[0];
      const caseId = flags['--case'];
      if (!receiptPath || !fs.existsSync(receiptPath)) {
        throw new Error('Valid receipt file path is required.');
      }
      if (!caseId || !caseId.includes('::')) {
        throw new Error('--case <relFile::fullTitle> is required.');
      }

      const original = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
      validateReceiptRecord(original, caseId);

      const { seed: requestedSeed, explicit: explicitSeed } = parseSeedFlag(flags);
      if (explicitSeed && requestedSeed !== original.seed) {
        throw new Error(
          `Replay refused: requested --seed ${requestedSeed} differs from receipt seed ${original.seed}.`,
        );
      }
      const perFileTimeoutMs = parseTimeoutFlag(flags);

      const currentInputs = computeWorkspaceInputDigest(rootDir);
      if (currentInputs !== original.inputs) {
        throw new Error(
          `Replay refused: current inputs (${currentInputs.slice(0, 12)}) differ from receipt inputs (${original.inputs.slice(0, 12)}).`,
        );
      }

      // Resolve through native discovery (prevents CLI injection from untrusted receipts)
      const inventory = discoverCases();
      if (!inventory.includes(caseId)) {
        throw new Error(
          `Replay refused: case "${caseId}" not found in authoritative discovery.`,
        );
      }

      const relFile = caseId.slice(0, caseId.indexOf('::'));
      const execution = runVitestCases({
        files: [relFile],
        caseIdFilter: caseId,
        seed: original.seed,
        perFileTimeoutMs,
      });
      const rec = reconcileExecution([caseId], execution);
      const replayReceipt = {
        version: manifest.contractVersion,
        inputs: currentInputs,
        seed: original.seed,
        run: randomUUID(),
        scope: 'focused',
        mode: 'cold',
        cases: execution.caseResults,
        reconciliation: rec,
        matchesOriginal:
          JSON.stringify(execution.caseResults[caseId]) ===
          JSON.stringify(original.cases[caseId]),
      };

      const outputObj = flags['--projection']
        ? toReceiptProjection(replayReceipt)
        : replayReceipt;

      if (flags['--projection'] || flags['--json']) {
        process.stdout.write(`${JSON.stringify(outputObj, null, 2)}\n`);
      } else {
        process.stdout.write(
          `Replay ${caseId}: verdict=${execution.caseResults[caseId]?.[0] ?? 'missing'}, matchesOriginal=${replayReceipt.matchesOriginal}\n`,
        );
      }
      process.exit(rec.passed && replayReceipt.matchesOriginal ? 0 : 1);
    }

    if (command === 'profile') {
      const { flags } = parseCliArgs(rest, {
        booleanFlags: new Set(['--json']),
        valueFlags: new Set(['--seed', '--timeout']),
      });
      const { seed } = parseSeedFlag(flags);
      const perFileTimeoutMs = parseTimeoutFlag(flags);
      const inventory = discoverCases();
      const allFiles = [
        ...new Set(inventory.map((id) => id.slice(0, id.indexOf('::')))),
      ].sort();
      const execution = runVitestCases({
        files: allFiles,
        seed,
        perFileTimeoutMs,
      });
      const rec = reconcileExecution(inventory, execution);
      const budgetMs = manifest.advisoryBudgets.fullGateMs;
      const warnThresholdMs = Math.round(
        budgetMs * manifest.advisoryBudgets.warnRatio,
      );

      const payload = {
        version: manifest.contractVersion,
        totalCases: inventory.length,
        wallMs: execution.wallMs,
        advisoryBudgetMs: budgetMs,
        warn80Pct: execution.wallMs >= warnThresholdMs,
        reconciled: rec.reconciled,
        passed: rec.passed,
        files: execution.fileStats.sort((a, b) => b.durationMs - a.durationMs),
      };

      if (flags['--json']) {
        process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
      } else {
        process.stdout.write(
          `Profile: ${payload.totalCases} cases in ${payload.wallMs} ms (budget=${budgetMs} ms, warn80Pct=${payload.warn80Pct})\n`,
        );
        for (const f of payload.files) {
          process.stdout.write(
            `  - ${f.file}: ${f.durationMs} ms (${f.caseCount} cases)\n`,
          );
        }
      }
      process.exit(rec.passed ? 0 : 1);
    }

    throw new Error(
      'Usage: node tools/test-cli.mjs <discover|plan|case|affected|replay|profile> [options]',
    );
  } catch (err) {
    process.stderr.write(
      `Error: ${err instanceof Error ? err.message : String(err)}\n`,
    );
    process.exit(2);
  }
}

main();
