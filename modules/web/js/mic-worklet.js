// Runs in the browser's audio thread during the microphone sync check. It looks at each block of microphone
// sound once and posts only the times of the clicks it finds (audio-clock seconds); no sound is kept or sent.
import { ClickFinder } from './mic-sync.js';

class MicClicks extends AudioWorkletProcessor {
  constructor() {
    super();
    this.finder = new ClickFinder(sampleRate);
  }

  process(inputs) {
    const samples = inputs[0]?.[0];
    if (samples) for (const frame of this.finder.push(samples, currentFrame)) this.port.postMessage(frame / sampleRate);
    return true;
  }
}

registerProcessor('mic-clicks', MicClicks);
