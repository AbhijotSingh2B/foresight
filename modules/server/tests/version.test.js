import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readVersion, commitFromGitFiles } from '../version.js';

const SHA = 'abcdef0123456789abcdef0123456789abcdef01';
const noGit = () => { throw new Error('git is not on the PATH'); };

function checkout(files) {
  const root = mkdtempSync(join(tmpdir(), 'ver-'));
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(join(root, name, '..'), { recursive: true });
    writeFileSync(join(root, name), body);
  }
  return root;
}

test('version: package version, commit and dirty flag from git', () => {
  const root = checkout({ 'package.json': '{"version":"2.0.0"}' });
  const run = (args) => (args[0] === 'rev-parse' ? 'abc1234\n' : ' M file.js\n');
  assert.equal(readVersion(root, { run }), '2.0.0+abc1234+dirty');
});

test('version: without the git program the commit comes from the .git files', () => {
  const root = checkout({
    'package.json': '{"version":"2.0.0"}', '.git/HEAD': 'ref: refs/heads/main\n', '.git/refs/heads/main': `${SHA}\n`,
  });
  assert.equal(readVersion(root, { run: noGit }), '2.0.0+abcdef0');
});

test('version: packed refs and a detached HEAD are read', () => {
  const packed = checkout({ '.git/HEAD': 'ref: refs/heads/main\n', '.git/packed-refs': `# pack-refs\n${SHA} refs/heads/main\n` });
  assert.equal(commitFromGitFiles(packed), 'abcdef0');
  assert.equal(commitFromGitFiles(checkout({ '.git/HEAD': `${SHA}\n` })), 'abcdef0');
});

test('version: a worktree (".git" is a file) finds the ref in the shared git folder', () => {
  const main = checkout({ '.git/refs/heads/feat': `${SHA}\n`, '.git/worktrees/w/HEAD': 'ref: refs/heads/feat\n', '.git/worktrees/w/commondir': '../..\n' });
  const root = checkout({ '.git': `gitdir: ${join(main, '.git', 'worktrees', 'w')}\n` });
  assert.equal(commitFromGitFiles(root), 'abcdef0');
});

test('version: nothing readable gives the package version, or unknown', () => {
  assert.equal(readVersion(checkout({ 'package.json': '{"version":"2.0.0"}' }), { run: noGit }), '2.0.0');
  assert.equal(readVersion(checkout({}), { run: noGit }), 'unknown');
});

test('version: the last part is the number of commits, major and minor come from package.json', () => {
  const root = checkout({ 'package.json': '{"version":"2.1.0"}' });
  const run = (args) => ({ 'rev-parse': 'abc1234\n', status: '', 'rev-list': '1432\n' })[args[0]];
  assert.equal(readVersion(root, { run }), '2.1.1432+abc1234');
  assert.equal(readVersion(root, { run: (args) => (args[0] === 'status' ? ' M x\n' : run(args)) }), '2.1.1432+abc1234+dirty');
  assert.equal(readVersion(root, { run: (args) => (args[0] === 'rev-list' ? 'many\n' : run(args)) }), '2.1.0+abc1234');
});
