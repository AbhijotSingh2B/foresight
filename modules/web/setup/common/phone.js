import { $, setText } from '../../core/dom.js';
import { drawQr } from '../../core/qr.js';
import { serverSwitch } from '../../ui/switch.js';

/** Letting a phone control the show: on or off, the address as a QR code, and the optional PIN. PC only. */
export function createPhone({ settings: { sync }, send }) {
  const allowed = serverSwitch($('phone-switch'), { sync, send: (on) => send({ type: 'phone', on }) });
  const pin = serverSwitch($('phone-pin-switch'), { sync, send: (on) => send({ type: 'phonePin', on }) });
  let drawn = '';

  function apply(phone) {
    if (!phone) return;
    allowed.follow(phone.on);
    pin.follow(phone.pinRequired);
    $('phone-info').hidden = !(phone.on && phone.url);
    setText($('phone-url'), phone.url ?? '');
    $('phone-qr-box').hidden = !phone.url;
    $('phone-pin-box').hidden = !phone.pinRequired;
    setText($('phone-pin'), phone.pin ?? '');
    if (phone.url && phone.url !== drawn) drawQr($('phone-qr'), (drawn = phone.url), 5);
  }

  return {
    hello(message) {
      $('pc-only').hidden = Boolean(message.isPhone);
      apply(message.phone);
    },
    state: (state) => apply(state.phone),
  };
}
