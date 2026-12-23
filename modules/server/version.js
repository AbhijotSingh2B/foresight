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

// "2.0.0+63bbdbc": the package version and the short git commit, read once at start. "+dirty" when files changed.
// Without the git program only the commit is known (no "+dirty"); with neither, "2.0.0" alone, or "unknown".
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
  } catch {
    commit = commit && /^[0-9a-f]{4,40}$/.test(commit) ? commit : commitFromGitFiles(root);
  }
  if (!commit) commit = commitFromGitFiles(root);
  if (!commit) return base;
  return base === 'unknown' ? commit : `${base}+${commit}${dirty ? '+dirty' : ''}`;
}
