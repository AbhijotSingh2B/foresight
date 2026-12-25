import { icon } from '../core/icons.js';

export default `
  <button type="button" class="strip-frame" id="strip-frame" aria-label="Strip options" aria-haspopup="dialog" aria-expanded="false"><canvas id="preview" role="img" aria-label="Live picture of the LED strip"></canvas><i class="wait-line" id="wait-line" aria-hidden="true" hidden></i><span class="strip-edit">${icon('settings')}Edit</span></button>
  <p class="hint strip-note" id="preview-note" role="status" hidden></p>`;
