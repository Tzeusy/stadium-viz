import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Kernel-enforced POSIX advisory file lock using `flock`.
 * Never deletes lock files and automatically releases if the holder crashes.
 */
export function acquireFlock(
  lockPath,
  { shared = false, nonBlocking = false, flockBin = 'flock' } = {},
) {
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  // Create lock file if absent without truncating or deleting it later.
  fs.closeSync(fs.openSync(lockPath, 'a'));

  const args = [shared ? '-s' : '-x'];
  if (nonBlocking) args.push('-n', '-E', '75');
  args.push(lockPath, '/bin/sh', '-c', 'printf LOCKED; read _');

  return new Promise((resolve, reject) => {
    const child = spawn(flockBin, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    child.stdin.on('error', () => {});

    let settled = false;
    let out = '';
    let err = '';

    const release = () =>
      new Promise((done) => {
        if (child.exitCode !== null || child.killed) {
          done();
          return;
        }
        child.once('close', () => done());
        try {
          child.stdin.end('\n');
        } catch {
          try {
            child.kill('SIGTERM');
          } catch {
            done();
          }
        }
      });

    child.stdout.on('data', (chunk) => {
      out += chunk.toString('utf8');
      if (!settled && out.includes('LOCKED')) {
        settled = true;
        resolve(release);
      }
    });

    child.stderr.on('data', (chunk) => {
      err += chunk.toString('utf8');
    });

    child.on('error', (error) => {
      if (!settled) {
        settled = true;
        reject(error);
      }
    });

    child.on('close', (code) => {
      if (!settled) {
        settled = true;
        if (nonBlocking && code === 75) {
          resolve(null);
        } else {
          reject(
            new Error(
              `flock failed (exit ${String(code)}) on "${lockPath}": ${err.trim()}`,
            ),
          );
        }
      }
    });
  });
}

export async function withFlock(lockPath, opts, fn) {
  const release = await acquireFlock(lockPath, opts);
  if (!release) return { acquired: false, value: undefined };
  try {
    const value = await fn();
    return { acquired: true, value };
  } finally {
    await release();
  }
}
