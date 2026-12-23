// Where the portable UxPlay build lives. Nothing here is on PATH: the receiver's own folder is put in the child's PATH only.
import { homedir } from 'node:os';

// LIGHTSHOW_TOOLS overrides the default of <your home folder>\.tools.
export const TOOLS = process.env.LIGHTSHOW_TOOLS ?? `${homedir()}\\.tools`;
export const UXPLAY_EXE = `${TOOLS}\\uxplay\\src\\build\\uxplay.exe`;
export const UXPLAY_BIN_DIR = `${TOOLS}\\msys64\\ucrt64\\bin`;
