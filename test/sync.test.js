import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'cli.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-sync-test-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const gitEnv = {
  GIT_AUTHOR_NAME: 'test', GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'test', GIT_COMMITTER_EMAIL: 'test@example.com',
};
// Each "computer" is a CLI run with its own library folder.
const cli = (library, ...args) =>
  execFileSync('node', [CLI, ...args], { env: { ...process.env, ...gitEnv, DOCS_LIBRARY: library }, encoding: 'utf8' });
const page = (library, rel, text) => {
  fs.mkdirSync(path.dirname(path.join(library, rel)), { recursive: true });
  fs.writeFileSync(path.join(library, rel), `---\ntitle: "${text}"\nsource: "https://x.dev/${rel}"\nfetched: "now"\n---\n\n${text}\n`);
};

test('two computers share one library through a git repo', () => {
  const remote = path.join(tmp, 'team.git');
  execFileSync('git', ['init', '--quiet', '--bare', '--initial-branch=main', remote]);
  const alice = path.join(tmp, 'alice');
  const bob = path.join(tmp, 'bob');

  // Alice already has a local library and uploads it to the empty team repo.
  page(alice, 'x.dev/a.md', 'from alice');
  cli(alice, 'setup', remote);

  // Bob has his own local page too; joining must keep his page and get Alice's, without deleting either.
  page(bob, 'x.dev/b.md', 'from bob');
  cli(bob, 'setup', remote);
  assert.ok(fs.existsSync(path.join(bob, 'x.dev/a.md')));
  assert.ok(fs.existsSync(path.join(bob, 'x.dev/b.md')));

  // Bob saves something new and syncs; Alice gets everything.
  page(bob, 'x.dev/c.md', 'later from bob');
  cli(bob, 'sync');
  cli(alice, 'sync');
  assert.match(cli(alice, 'list'), /x\.dev\t3 pages/);
  assert.ok(!fs.readFileSync(path.join(alice, '.gitignore'), 'utf8').includes('.md'));
  assert.ok(!execFileSync('git', ['-C', alice, 'ls-files'], { encoding: 'utf8' }).includes('.updated'));
});
