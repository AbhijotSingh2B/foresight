import test from 'node:test';

// Marks a test as slow (long runs of generated audio, or long fuzzing). `npm run test:quick` skips every test whose name ends in " - slow".
export const SLOW_TAG = ' - slow';
export const slow = (name, ...rest) => test(name + SLOW_TAG, ...rest);
