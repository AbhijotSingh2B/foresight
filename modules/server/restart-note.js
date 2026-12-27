// A restart (Foresight, the tray, controller.py --restart) leaves a short-lived note, so the new show knows it
// follows one that was just running. A plain stop and a later start leave none.
import { rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const FRESH_MS = 120_000;

export const restartNote = (port, dir = tmpdir()) => join(dir, `lightshow-restart-${port}`);

/** True when a fresh note was there. The note is removed either way. */
export function takeRestartNote(port, dir) {
  const file = restartNote(port, dir);
  try {
    const age = Date.now() - statSync(file).mtimeMs;
    rmSync(file, { force: true });
    return age < FRESH_MS;
  } catch {
    return false;
  }
}
