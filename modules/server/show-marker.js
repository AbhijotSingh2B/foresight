// Says "this process is a light show" to the launcher (launcher/shows.ps1): one small file per running
// show in the temp folder. A command line like `node --watch main.js` cannot tell this project from another.
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const MARKER_DIR = join(tmpdir(), 'lightshow-shows');

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

// A show that was killed leaves its file behind. After a watch restart the new one takes its place.
function removeStale(dir, ownWatcher) {
  for (const name of readdirSync(dir)) {
    try {
      const { pid, watcher } = JSON.parse(readFileSync(join(dir, name), 'utf8'));
      if (!alive(pid) && !(watcher && watcher !== ownWatcher && alive(watcher))) rmSync(join(dir, name), { force: true });
    } catch {
      // unreadable or gone meanwhile: leave it
    }
  }
}

/** Writes this process's marker and returns a function that removes it. Never throws. */
export function writeShowMarker({ root, dir = MARKER_DIR, pid = process.pid, ppid = process.ppid, env = process.env, log = () => {} }) {
  const file = join(dir, `${pid}.json`);
  try {
    mkdirSync(dir, { recursive: true });
    // Under `node --watch` the parent is part of the show too: it starts the show again after a change.
    const watcher = env.WATCH_REPORT_DEPENDENCIES ? ppid : null;
    removeStale(dir, watcher);
    writeFileSync(file, JSON.stringify({ pid, watcher, root, at: Date.now() }));
  } catch (err) {
    log(`Could not write the show marker: ${err.message}`);
  }
  return () => {
    try {
      rmSync(file, { force: true });
    } catch {
      // the next show to start removes it
    }
  };
}
