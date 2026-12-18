import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

// "2.0.0+63bbdbc": the package version and the short git commit, read once at start. "+dirty" when files changed.
export function readVersion(root, { run = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }) } = {}) {
  let base = 'unknown';
  try {
    const { version } = JSON.parse(readFileSync(`${root}/package.json`, 'utf8'));
    if (typeof version === 'string' && version) base = version;
  } catch {
    // no package.json: the commit alone
  }
  try {
    const commit = run(['rev-parse', '--short', 'HEAD']).trim();
    if (!/^[0-9a-f]{4,40}$/.test(commit)) return 'unknown';
    const dirty = run(['status', '--porcelain']).trim() !== '';
    return `${base}+${commit}${dirty ? '+dirty' : ''}`;
  } catch {
    return 'unknown';
  }
}
