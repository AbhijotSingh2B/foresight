import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const text = (file) => readFileSync(file, 'utf8').trim();

// The short commit read straight from the .git files, for when the git program can't be run (not on the PATH of the
// process that started the show, or too slow). Follows a worktree's ".git" file and packed refs. null when unreadable.
export function commitFromGitFiles(root) {
  try {
    let gitDir = join(root, '.git');
    if (statSync(gitDir).isFile()) gitDir = resolve(root, text(gitDir).replace(/^gitdir:\s*/, ''));
    const head = text(join(gitDir, 'HEAD'));
    if (/^[0-9a-f]{40}$/.test(head)) return head.slice(0, 7);
    const ref = head.replace(/^ref:\s*/, '');
    const common = existsSync(join(gitDir, 'commondir')) ? resolve(gitDir, text(join(gitDir, 'commondir'))) : gitDir;
    for (const dir of [gitDir, common]) {
      if (existsSync(join(dir, ref))) return text(join(dir, ref)).slice(0, 7);
    }
    const packed = readFileSync(join(common, 'packed-refs'), 'utf8').split('\n').find((line) => line.endsWith(` ${ref}`));
    return packed ? packed.slice(0, 7) : null;
  } catch {
    return null;
  }
}

// "2.1.1432+63bbdbc": major.minor from package.json, the number of commits as the last part, then the short git commit,
// read once at start. "+dirty" when files changed. Major is a big change, minor a feature that is not game changing
// (raised by hand in package.json, "2.1.0"); the last part is the commit count, so every commit makes a new version.
// Without the git program only the commit is known (the package's own last part stays, no "+dirty"); with neither,
// "2.1.0" alone, or "unknown".
export function readVersion(root, { run = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }) } = {}) {
  let base = 'unknown';
  try {
    const { version } = JSON.parse(readFileSync(`${root}/package.json`, 'utf8'));
    if (typeof version === 'string' && version) base = version;
  } catch {
    // no package.json: the commit alone
  }
  let commit = null;
  let dirty = false;
  try {
    commit = run(['rev-parse', '--short', 'HEAD']).trim();
    if (!/^[0-9a-f]{4,40}$/.test(commit)) commit = null;
    else dirty = run(['status', '--porcelain']).trim() !== '';
    const count = run(['rev-list', '--count', 'HEAD']).trim();
    if (commit && /^\d{1,7}$/.test(count)) base = base.replace(/^(\d+\.\d+)\.\d+/, `$1.${count}`);
  } catch {
    commit = commit && /^[0-9a-f]{4,40}$/.test(commit) ? commit : commitFromGitFiles(root);
  }
  if (!commit) commit = commitFromGitFiles(root);
  if (!commit) return base;
  return base === 'unknown' ? commit : `${base}+${commit}${dirty ? '+dirty' : ''}`;
}
