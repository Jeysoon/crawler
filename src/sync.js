// Shares the library with a team through a git repository: pull before reading, push after harvesting.
// A library that isn't a git repo is purely local and every function here is a no-op.
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { LIBRARY_DIR, markUpdated } from './store.js';

const run = promisify(execFile);
const IGNORE = '.updated\n.DS_Store\n';

async function git(...args) {
  try {
    const { stdout } = await run('git', ['-C', LIBRARY_DIR, ...args], { maxBuffer: 64 * 1024 * 1024 });
    return stdout.trim();
  } catch (err) {
    if (err.code === 'ENOENT') throw new Error('git is not installed.');
    throw new Error(`git ${args[0]} failed: ${(err.stderr || err.message).trim()}`);
  }
}

const exists = (p) => fs.access(p).then(() => true, () => false);

export async function isShared() {
  return (await exists(path.join(LIBRARY_DIR, '.git'))) && (await git('remote')).length > 0;
}

/**
 * Connects the library to a team git repo. Clones it when there is no local library;
 * when there is one already, uploads it to the (empty or existing) repo, merging both.
 */
export async function setupLibrary(remote) {
  if (await exists(path.join(LIBRARY_DIR, '.git'))) {
    throw new Error(`${LIBRARY_DIR} is already a git repo. Use "sync" to update it.`);
  }
  const hasLocal = (await fs.readdir(LIBRARY_DIR).catch(() => [])).length > 0;
  if (!hasLocal) {
    await run('git', ['clone', '--quiet', '--', remote, LIBRARY_DIR]);
  } else {
    await git('init', '--quiet', '--initial-branch=main');
    await git('remote', 'add', 'origin', remote);
    const remoteHasMain = (await git('ls-remote', '--heads', 'origin', 'main')).length > 0;
    if (remoteHasMain) {
      await git('fetch', '--quiet', 'origin', 'main');
      await git('reset', '--quiet', 'origin/main'); // keep local files, adopt the team's history
      // Team files this machine doesn't have yet now look deleted; restore them instead of pushing deletions.
      const missing = (await git('ls-files', '--deleted')).split('\n').filter(Boolean);
      for (let i = 0; i < missing.length; i += 200) await git('checkout', '--', ...missing.slice(i, i + 200));
    }
  }
  const ignoreFile = path.join(LIBRARY_DIR, '.gitignore');
  if (!(await exists(ignoreFile))) await fs.writeFile(ignoreFile, IGNORE);
  await publishLibrary('Add existing library');
  await markUpdated();
}

/** Gets everyone else's latest saves. */
export async function pullLibrary() {
  if (!(await isShared())) return false;
  if (!(await git('ls-remote', '--heads', 'origin', 'main'))) return true; // empty team repo: nothing to get yet
  // On conflict, prefer the local copy: it is a fresher download of the same page.
  await git('pull', '--quiet', '--rebase', '--autostash', '-X', 'theirs', 'origin', 'main');
  await markUpdated();
  return true;
}

/** Commits local saves and pushes them, plus any earlier commits whose push failed. */
export async function publishLibrary(message) {
  if (!(await isShared())) return false;
  await git('add', '-A');
  if (await git('status', '--porcelain')) await git('commit', '--quiet', '-m', message);
  const unpushed = await git('log', '--oneline', 'HEAD', '--not', '--remotes=origin');
  if (!unpushed) return false;
  try {
    await git('push', '--quiet', '-u', 'origin', 'HEAD:main');
  } catch {
    // Someone pushed in the meantime: rebase onto their work and try once more.
    await git('pull', '--quiet', '--rebase', '-X', 'theirs', 'origin', 'main');
    await git('push', '--quiet', '-u', 'origin', 'HEAD:main');
  }
  return true;
}
