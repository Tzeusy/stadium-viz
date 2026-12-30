#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checkDocumentationIntegrity,
  checkModuleLayers,
  checkSuiteIntegrity,
} from './lib/graph.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const jsonMode = process.argv.includes('--json');

const manifest = JSON.parse(
  fs.readFileSync(path.join(rootDir, 'tools/host-tools.json'), 'utf8'),
);

const suite = checkSuiteIntegrity(rootDir);
const layers = checkModuleLayers(rootDir, manifest.layers);
const docs = checkDocumentationIntegrity(rootDir, manifest.checkedDocs);

const allViolations = [
  ...suite.violations,
  ...layers.violations,
  ...docs.violations,
];
const ok = suite.ok && layers.ok && docs.ok;

const report = {
  version: manifest.contractVersion,
  ok,
  checks: {
    suiteIntegrity: suite,
    moduleLayers: layers,
    documentationIntegrity: docs,
  },
  totalViolations: allViolations.length,
};

if (jsonMode) {
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
} else if (ok) {
  process.stdout.write(
    `[guards] PASS: ${suite.testFileCount} test file(s), ${layers.checkedFiles} src file(s), ${docs.checkedDocs} doc(s) verified.\n`,
  );
} else {
  process.stderr.write(
    `[guards] FAIL: ${allViolations.length} violation(s) found:\n`,
  );
  for (const v of allViolations) {
    process.stderr.write(`  - [${v.rule}] ${v.file}: ${v.message}\n`);
  }
}

process.exit(ok ? 0 : 1);
