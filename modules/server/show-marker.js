// Says "this process is a light show" to the launcher (launcher/shows.ps1): one small file per running
// show in the temp folder. The launcher stops a show by force, so it first asks for a save here: it puts <pid>.save
// beside the marker, and the show saves and takes that file away. A command line like `node --watch main.js` cannot tell this project from another.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, watch, writeFileSync } from 'node:fs';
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

function answer(request, save) {
  if (!existsSync(request)) return;
  try {
    save();
    rmSync(request, { force: true });
  } catch {
    // no answer: the launcher waits a moment and goes on
  }
}

/** Writes this process's marker and returns a function that removes it. save(): called when the launcher is about to stop the show. Never throws. */
export function writeShowMarker({ root, dir = MARKER_DIR, pid = process.pid, ppid = process.ppid, env = process.env, log = () => {}, save = null }) {
  const file = join(dir, `${pid}.json`);
  const request = join(dir, `${pid}.save`);
  let watcher = null;
  try {
    mkdirSync(dir, { recursive: true });
    // Under `node --watch` the parent is part of the show too: it starts the show again after a change.
    const parent = env.WATCH_REPORT_DEPENDENCIES ? ppid : null;
    removeStale(dir, parent);
    if (save) {
      rmSync(request, { force: true });
      watcher = watch(dir, { persistent: false }, () => answer(request, save));
      watcher.on('error', () => {});
    }
    writeFileSync(file, JSON.stringify({ pid, watcher: parent, root, at: Date.now(), saves: Boolean(watcher) }));
  } catch (err) {
    log(`Could not write the show marker: ${err.message}`);
  }
  return () => {
    watcher?.close();
    try {
      rmSync(file, { force: true });
    } catch {
      // the next show to start removes it
    }
  };
}
