import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PhoneAccess, hostAllowed, isLoopbackAddress, isPrivateIPv4, originMatchesHost, pickLanAddress } from '../access.js';

test('PIN is six digits and new each time', () => {
  const access = new PhoneAccess();
  access.pinRequired = true;
  const pins = new Set();
  for (let i = 0; i < 20; i++) {
    const pin = access.enable();
    assert.match(pin, /^\d{6}$/);
    pins.add(pin);
  }
  assert.ok(pins.size > 10);
});

test('right PIN gives a session, wrong PIN does not', () => {
  const access = new PhoneAccess();
  access.pinRequired = true;
  const pin = access.enable();
  const wrong = pin === '000000' ? '000001' : '000000';
  assert.equal(access.attempt('1.1.1.1', wrong).result, 'wrong');
  const ok = access.attempt('1.1.1.1', pin);
  assert.equal(ok.result, 'ok');
  assert.match(access.cookieFor(ok.token), /HttpOnly; SameSite=Strict/);
  assert.equal(access.isAuthorised(`a=b; show_session=${ok.token}`), true);
  assert.equal(access.isAuthorised('show_session=deadbeef'), false);
  assert.equal(access.isAuthorised(undefined), false);
});

test('five wrong tries per address per minute', () => {
  let now = 0;
  const access = new PhoneAccess({ now: () => now });
  access.pinRequired = true;
  const pin = access.enable();
  const wrong = pin === '000000' ? '000001' : '000000';
  for (let i = 0; i < 5; i++) assert.equal(access.attempt('a', wrong).result, 'wrong');
  assert.equal(access.attempt('a', pin).result, 'limited');
  assert.equal(access.attempt('b', pin).result, 'ok');
  now += 61_000;
  assert.equal(access.attempt('a', pin).result, 'ok');
});

test('30 wrong tries in total lock phone access until it is turned on again', () => {
  const access = new PhoneAccess();
  access.pinRequired = true;
  const pin = access.enable();
  const wrong = pin === '000000' ? '000001' : '000000';
  let last;
  for (let i = 0; i < 30; i++) last = access.attempt(`10.0.0.${i % 10}`, wrong).result;
  assert.equal(last, 'locked');
  assert.equal(access.attempt('10.9.9.9', pin).result, 'locked');
  const fresh = access.enable();
  assert.equal(access.attempt('10.9.9.9', fresh).result, 'ok');
});

test('turning off ends sessions and refuses attempts', () => {
  const access = new PhoneAccess();
  access.pinRequired = true;
  const { token } = access.attempt('a', access.enable());
  access.disable();
  assert.equal(access.isAuthorised(`show_session=${token}`), false);
  assert.equal(access.attempt('a', '123456').result, 'off');
  assert.equal(access.pin, null);
});

test('host and origin checks', () => {
  const hosts = new Set(['127.0.0.1:4100', 'localhost:4100']);
  assert.equal(hostAllowed('127.0.0.1:4100', hosts), true);
  assert.equal(hostAllowed('LOCALHOST:4100', hosts), true);
  assert.equal(hostAllowed('evil.com:4100', hosts), false);
  assert.equal(hostAllowed('127.0.0.1', hosts), false);
  assert.equal(hostAllowed(undefined, hosts), false);
  assert.equal(originMatchesHost('http://127.0.0.1:4100', '127.0.0.1:4100'), true);
  assert.equal(originMatchesHost('http://evil.com', '127.0.0.1:4100'), false);
  assert.equal(originMatchesHost('null', '127.0.0.1:4100'), false);
});

test('address helpers', () => {
  assert.equal(isLoopbackAddress('127.0.0.1'), true);
  assert.equal(isLoopbackAddress('::1'), true);
  assert.equal(isLoopbackAddress('192.168.1.5'), false);
  for (const ip of ['10.1.2.3', '172.16.0.1', '172.31.255.1', '192.168.0.9']) assert.equal(isPrivateIPv4(ip), true, ip);
  for (const ip of ['172.32.0.1', '8.8.8.8', '169.254.1.1', '100.64.0.1', 'x']) assert.equal(isPrivateIPv4(ip), false, ip);
});

test('LAN address prefers the default route and only private ranges', () => {
  const nic = (address, internal = false) => [{ family: 'IPv4', address, internal }];
  const interfaces = { vpn: nic('10.8.0.2'), wifi: nic('192.168.1.20'), lo: nic('127.0.0.1', true), apipa: nic('169.254.3.3'), pub: nic('8.8.4.4') };
  assert.equal(pickLanAddress(interfaces, ['192.168.1.20']), '192.168.1.20');
  assert.equal(pickLanAddress(interfaces, ['8.8.4.4']), '10.8.0.2');
  assert.equal(pickLanAddress({ pub: nic('8.8.4.4') }), null);
});

test('without a PIN (the default) a phone needs nothing but the listener being on; typing a PIN does nothing', () => {
  const access = new PhoneAccess();
  assert.equal(access.isAuthorised(undefined), false, 'off: nobody');
  access.enable();
  assert.equal(access.isAuthorised(undefined), true);
  assert.equal(access.attempt('10.0.0.5', access.pin).result, 'wrong');
  access.setPinRequired(true);
  assert.equal(access.isAuthorised(undefined), false);
  const { token } = access.attempt('10.0.0.5', access.pin);
  assert.equal(access.isAuthorised(access.cookieFor(token).split(';')[0]), true);
  access.setPinRequired(false);
  assert.equal(access.sessions.size, 0, 'switching signs sessions out');
});
