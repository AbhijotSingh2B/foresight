// Opens the Foresight icon in the Windows system tray (launcher/tray.py) for this show. Never throws, and the show never
// waits for it: without Python there is simply no icon.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

/** The windowless Python beside the one the audio helper uses, or null. */
export function trayPython({ env = process.env, home = homedir(), exists = existsSync } = {}) {
  const python = env.LIGHTSHOW_PYTHON || join(home, '.venvs', 'wled-lightshow', 'Scripts', 'python.exe');
  const windowless = join(dirname(python), 'pythonw.exe');
  return exists(windowless) ? windowless : null;
}

/** A show on a copy of the data (SHOW_DATA) is a test, so it gets an icon only when asked with --tray. */
export function wantsTray({ platform = process.platform, env = process.env, args = process.argv } = {}) {
  if (platform !== 'win32' || args.includes('--no-tray')) return false;
  return !env.SHOW_DATA || args.includes('--tray');
}

export function openTray({ root, port, pid = process.pid, python = trayPython(), run = spawn, log = () => {} }) {
  if (!python) return;
  try {
    const args = [join(root, 'launcher', 'tray.py'), '--port', String(port), '--pid', String(pid)];
    const child = run(python, args, { detached: true, stdio: 'ignore', windowsHide: true });
    child.on('error', (err) => log(`No tray icon: ${err.message}`));
    child.unref();
  } catch (err) {
    log(`No tray icon: ${err.message}`);
  }
}
