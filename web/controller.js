'use strict';
const $ = id => document.getElementById(id);
let socket, raw = null, center = null, filtered = 0, armed = false, gas = false, brake = false;
let sensorAt = 0, sentAt = 0, awaitingAck = false, wakeLock;
let sensorSource = null, sensorProblem = 'No sensor readings yet. In Android Chrome, allow Motion sensors in Settings → Site settings, then reload this page.';
const token = location.hash.slice(1);
const say = text => { $('status').textContent = text; };
function stop(message = 'Stopped. Tap Drive when ready.') {
  armed = gas = brake = false;
  $('gas').classList.remove('pressed'); $('brake').classList.remove('pressed');
  send(true); say(message);
}
function send(force = false) {
  if (socket?.readyState !== WebSocket.OPEN) return;
  if (!force && (awaitingAck || socket.bufferedAmount > 1024)) return;
  const fresh = performance.now() - sensorAt < 500;
  socket.send(JSON.stringify({steer: fresh ? filtered : 0, gas, brake, armed: armed && fresh}));
  if (!awaitingAck) sentAt = performance.now();
  awaitingAck = true;
}
function readTilt(x, y, source) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  // Keep one coordinate source per connection so fallback cannot jump the wheel.
  if (sensorSource && sensorSource !== source) return;
  if (Math.hypot(x, y) < 0.3) {
    raw = null;
    sensorProblem = 'Phone is too flat. Lift it upright with the screen facing you, like a steering wheel.';
    $('sensor').textContent = 'Lift phone upright';
    if (armed) stop(sensorProblem);
    return;
  }
  sensorSource = source;
  raw = Math.atan2(x, y) * 180 / Math.PI;
  sensorAt = performance.now();
  sensorProblem = '';
  $('sensor').textContent = `${source} sensor ready`;
  if (center === null) return;
  const delta = ((raw - center + 540) % 360) - 180;
  const target = Math.max(-1, Math.min(1, delta / 35)) * ($('invert').checked ? -1 : 1);
  filtered += 0.35 * (target - filtered);
  $('wheel').style.transform = `rotate(${filtered * 35}deg)`;
  $('reading').textContent = `${Math.round(filtered * 35)}° · ${filtered < -0.18 ? 'LEFT' : filtered > 0.18 ? 'RIGHT' : 'NEUTRAL'}`;
}
window.addEventListener('devicemotion', event => {
  const g = event.accelerationIncludingGravity;
  if (g && Number.isFinite(g.x) && Number.isFinite(g.y)) readTilt(g.x / 9.81, g.y / 9.81, 'Motion');
});
// Some phones expose orientation but not usable accelerationIncludingGravity.
window.addEventListener('deviceorientation', event => {
  if (!Number.isFinite(event.beta) || !Number.isFinite(event.gamma)) return;
  const beta = event.beta * Math.PI / 180, gamma = event.gamma * Math.PI / 180;
  readTilt(-Math.cos(beta) * Math.sin(gamma), Math.sin(beta), 'Orientation');
});
async function requestSensors() {
  const apis = [globalThis.DeviceMotionEvent, globalThis.DeviceOrientationEvent].filter(Boolean);
  if (!apis.length) throw new Error('This browser has no motion sensor API. Open the link in Chrome on Android.');
  const results = await Promise.all(apis.map(async api => {
    try { return typeof api.requestPermission !== 'function' || await api.requestPermission() === 'granted'; }
    catch { return false; }
  }));
  if (!results.some(Boolean)) throw new Error('Motion permission denied. Allow Motion sensors in Chrome Site settings and reload.');
}
$('connect').onclick = async () => {
  if (!window.isSecureContext) return say('Motion sensors need HTTPS. Open the https:// address printed on your PC.');
  if (!token) return say('Open the full PC link, including the # pairing code.');
  try {
    await requestSensors();
    if (socket) { socket.onclose = socket.onerror = socket.onmessage = socket.onopen = null; socket.close(); }
    socket = null; awaitingAck = false; sentAt = 0;
    armed = gas = brake = false; center = null; filtered = 0;
    sensorSource = null; raw = null; sensorAt = 0;
    sensorProblem = 'No sensor readings yet. In Android Chrome, allow Motion sensors in Settings → Site settings, then reload this page.';
    $('sensor').textContent = 'Waiting for motion sensor';
    $('drive').disabled = $('calibrate').disabled = true; $('connect').disabled = true;
    const status = await fetch(`/connection-status?token=${encodeURIComponent(token)}`, {cache: 'no-store'});
    const mode = await status.text();
    if (!status.ok) throw new Error(mode);
    let failure = '';
    socket = new WebSocket(`wss://${location.host}/ws?token=${encodeURIComponent(token)}`);
    socket.onopen = () => {
      awaitingAck = false;
      // Calibration must remain clickable even when sensors are unavailable:
      // its handler explains the problem instead of leaving a disabled dead end.
      $('calibrate').disabled = false;
      say(`${mode} connected. Hold your phone upright in landscape and tap Calibrate.`); send();
    };
    socket.onmessage = () => { $('latency').textContent = `${Math.round(performance.now() - sentAt)} ms round trip`; awaitingAck = false; };
    socket.onclose = event => {
      awaitingAck = false; sentAt = 0;
      armed = gas = brake = false; $('connect').disabled = false; $('drive').disabled = $('calibrate').disabled = true;
      $('latency').textContent = 'Offline'; say(`${event?.reason || failure || 'Connection closed. Check Wi-Fi and use the current PC pairing link.'} Controls released.`);
      $('gas').classList.remove('pressed'); $('brake').classList.remove('pressed');
    };
    socket.onerror = () => { failure = 'Connection failed. Check PC server, pairing link, Wi-Fi, and firewall.'; say(failure); };
    try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* screen wake lock is optional */ }
  } catch (error) { $('connect').disabled = false; say(error.message); }
};
$('calibrate').onclick = () => {
  if (socket?.readyState !== WebSocket.OPEN) return say('Connect to the PC first.');
  stop();
  center = null; $('drive').disabled = true;
  if (raw === null || performance.now() - sensorAt > 500) return say(sensorProblem || 'Sensor readings paused. Move the phone gently; if this persists, allow Motion sensors in Chrome Site settings and reload.');
  center = raw; filtered = 0; $('drive').disabled = false; say('Center set. Tap Drive, then focus the game on your PC.');
};
$('drive').onclick = () => {
  if (center === null || socket?.readyState !== WebSocket.OPEN || performance.now() - sensorAt > 500) return say('Connect and calibrate with your phone upright first.');
  armed = true; say('Driving. Tilt to steer; hold a pedal.'); send();
};
$('stop').onclick = () => stop();
$('invert').onchange = () => { filtered = 0; stop('Steering reversed. Tap Drive when ready.'); };
for (const id of ['gas', 'brake']) {
  const button = $(id);
  const release = () => { if (id === 'gas') gas = false; else brake = false; button.classList.remove('pressed'); send(true); };
  button.onpointerdown = event => {
    event.preventDefault(); if (!armed) return;
    button.setPointerCapture(event.pointerId);
    if (id === 'gas') gas = true; else brake = true;
    button.classList.add('pressed'); send();
  };
  button.onpointerup = button.onpointercancel = button.onlostpointercapture = release;
  button.oncontextmenu = event => event.preventDefault();
}
document.addEventListener('visibilitychange', () => { if (document.hidden) { stop('Paused because the page was hidden.'); wakeLock?.release(); } });
window.addEventListener('pagehide', () => { stop(); socket?.close(); });
window.addEventListener('blur', () => stop());
window.addEventListener('orientationchange', () => { stop('Phone orientation changed. Calibrate again.'); center = null; $('drive').disabled = true; });
setInterval(() => {
  if (armed && performance.now() - sensorAt > 500) stop('Sensor paused. Hold the phone upright, then tap Drive.');
  if (socket?.readyState === WebSocket.OPEN && awaitingAck && performance.now() - sentAt > 250) { stop('Connection too slow. Reconnect to continue.'); socket?.close(4000, 'Connection too slow. Reconnect to continue.'); }
  send();
}, 1000 / 60);
