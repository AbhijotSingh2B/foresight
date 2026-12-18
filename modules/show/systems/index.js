import club from './club/index.js';
import concert from './concert/index.js';
import drums from './drums/index.js';
import flow from './flow/index.js';
import legacy from './legacy/index.js';

// Each entry: { id, name, description, patterns, create({ count, settings, limiter }) }.
// `patterns` says whether the system plays the shared strobe patterns (Legacy keeps its own strobe).
export const SYSTEMS = [concert, legacy, drums, club, flow];
export const SYSTEM_IDS = SYSTEMS.map(({ id }) => id);
export const DEFAULT_SYSTEM = 'concert';
export { BaseSystem } from './base.js';
