const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
let now = 1000, timer;
const listeners = {}, elements = {};
const html = fs.readFileSync('web/index.html', 'utf8');
const element = id => elements[id] ??= { disabled: new RegExp(`<button[^>]*id="${id}"[^>]*\\bdisabled\\b`).test(html), checked: false, style: {}, classList: { add() {}, remove() {} }, setPointerCapture() {} };
const click = id => { assert.equal(element(id).disabled, false, `${id} must be enabled for a real click`); return element(id).onclick(); };
class Socket {
  static OPEN = 1;
  constructor() { this.readyState = 1; this.bufferedAmount = 0; this.messages = []; Socket.last = this; }
  send(data) { this.messages.push(JSON.parse(data)); }
  close() { this.readyState = 3; this.onclose?.(); }
}
const context = vm.createContext({
  document: {getElementById: element, addEventListener: (name, fn) => listeners[name] = fn},
  window: {isSecureContext: true, addEventListener: (name, fn) => listeners[name] = fn},
  location: {hash: '#test', host: 'localhost'}, navigator: {}, performance: {now: () => now},
  WebSocket: Socket, DeviceMotionEvent: class {}, DeviceOrientationEvent: class {}, setInterval: fn => { timer = fn; },
  fetch: async () => ({ok: true, text: async () => 'Driving mode'}),
});
vm.runInContext(fs.readFileSync('web/controller.js', 'utf8'), context);
(async () => {
  assert.equal(element('calibrate').disabled, true);
  assert.equal(element('drive').disabled, true);
  await click('connect'); Socket.last.onopen(); Socket.last.onmessage();
  click('calibrate');
  assert.match(element('status').textContent, /No sensor readings/);
  assert.equal(element('drive').disabled, true, 'no sensor must never arm steering');
  listeners.devicemotion({accelerationIncludingGravity: {x: null, y: null}});
  click('calibrate'); assert.equal(element('drive').disabled, true);
  listeners.devicemotion({accelerationIncludingGravity: {x: 0, y: 0}});
  click('calibrate'); assert.match(element('status').textContent, /too flat/);
  listeners.devicemotion({accelerationIncludingGravity: {x: 9.8, y: 0}});
  click('calibrate'); Socket.last.onmessage(); click('drive'); Socket.last.onmessage();
  for (let i = 0; i < 12; i++) listeners.devicemotion({accelerationIncludingGravity: {x: 8, y: -5}});
  timer(); assert(Socket.last.messages.at(-1).steer > .18);
  Socket.last.onmessage(); element('gas').onpointerdown({preventDefault() {}, pointerId: 1});
  assert.equal(Socket.last.messages.at(-1).gas, true);
  element('gas').onpointercancel(); assert.equal(Socket.last.messages.at(-1).gas, false);
  Socket.last.onmessage(); now += 600; timer();
  assert.equal(Socket.last.messages.at(-1).armed, false, 'stale sensor disarms');
  listeners.devicemotion({accelerationIncludingGravity: {x: 9.8, y: 0}});
  Socket.last.onmessage(); element('drive').onclick(); Socket.last.onmessage();
  listeners.blur(); assert.equal(Socket.last.messages.at(-1).armed, false, 'blur disarms');
  listeners.orientationchange(); assert.equal(element('drive').disabled, true);
  // Disconnect with an outstanding packet, then retry after its deadline.
  Socket.last.close(); now += 1000;
  await element('connect').onclick();
  Socket.last.readyState = 0; timer();
  assert.equal(Socket.last.readyState, 0, 'old acknowledgement timeout must not close a new handshake');
  Socket.last.readyState = 1; Socket.last.onopen();
  Socket.last.onclose({reason: 'Windows rejected keyboard input.'});
  assert.match(element('status').textContent, /Windows rejected keyboard input/);
  await click('connect'); Socket.last.onopen(); Socket.last.onmessage();
  listeners.deviceorientation({beta: 0, gamma: -80});
  click('calibrate'); Socket.last.onmessage(); click('drive'); Socket.last.onmessage();
  assert.match(element('sensor').textContent, /Orientation sensor ready/);
  for (let i = 0; i < 12; i++) listeners.deviceorientation({beta: -30, gamma: -80});
  timer(); assert(Socket.last.messages.at(-1).steer > .18, 'orientation fallback steers');
  Socket.last.onmessage();
  listeners.devicemotion({accelerationIncludingGravity: {x: -9.8, y: 0}});
  assert.match(element('sensor').textContent, /Orientation/, 'source cannot change after calibration');
  now += 600; timer(); click('calibrate');
  assert.equal(element('drive').disabled, true, 'stale calibration must disable Drive');
  console.log('PASS: real HTML button defaults, missing/null/flat sensors, calibration, orientation fallback, steering, pedals, sensor timeout, reconnect, errors.');
})().catch(error => { console.error(error); process.exitCode = 1; });
