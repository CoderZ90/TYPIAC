const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
let now = 1000,
    timer;
const listeners = {},
    elements = {};
const html = fs.readFileSync('web/index.html', 'utf8');
const element = (id) =>
    (elements[id] ??= {
        disabled: new RegExp(`<button[^>]*id="${id}"[^>]*\\bdisabled\\b`).test(
            html,
        ),
        checked: false,
        style: {},
        classList: { add() {}, remove() {} },
        setPointerCapture() {},
    });
const click = (id) => {
    assert.equal(
        element(id).disabled,
        false,
        `${id} must be enabled for a real click`,
    );
    return element(id).onclick();
};
class Socket {
    static OPEN = 1;
    constructor() {
        this.readyState = 1;
        this.bufferedAmount = 0;
        this.messages = [];
        Socket.last = this;
    }
    send(data) {
        this.messages.push(JSON.parse(data));
    }
    close() {
        this.readyState = 3;
        this.onclose?.();
    }
}
const context = vm.createContext({
    document: {
        getElementById: element,
        addEventListener: (name, fn) => (listeners[name] = fn),
    },
    window: {
        isSecureContext: true,
        addEventListener: (name, fn) => (listeners[name] = fn),
    },
    location: { hash: '#test', host: 'localhost' },
    navigator: {},
    performance: { now: () => now },
    WebSocket: Socket,
    DeviceMotionEvent: class {},
    DeviceOrientationEvent: class {},
    setInterval: (fn) => {
        timer = fn;
    },
    fetch: async () => ({ ok: true, text: async () => 'Driving mode' }),
    localStorage: {
        getItem: (key) => (key === 'phone-wheel-pairing' ? '12345678' : null),
        setItem: (key, value) => {
            if (key === 'phone-wheel-pairing') assert.equal(value, '12345678');
            else assert(Number.isFinite(JSON.parse(value).range));
        },
    },
});
vm.runInContext(fs.readFileSync('web/wheel-filter.js', 'utf8'), context);
vm.runInContext(fs.readFileSync('web/controller.js', 'utf8'), context);
(async () => {
    assert.equal(element('calibrate').disabled, true);
    assert.equal(element('drive').disabled, true);
    await click('connect');
    Socket.last.onopen();
    Socket.last.onmessage();
    click('calibrate');
    assert.match(element('status').textContent, /No sensor readings/);
    assert.equal(
        element('drive').disabled,
        true,
        'no sensor must never arm steering',
    );
    listeners.devicemotion({
        accelerationIncludingGravity: { x: null, y: null },
    });
    click('calibrate');
    assert.equal(element('drive').disabled, true);
    listeners.devicemotion({ accelerationIncludingGravity: { x: 0, y: 0 } });
    click('calibrate');
    assert.match(element('status').textContent, /too flat/);
    listeners.devicemotion({ accelerationIncludingGravity: { x: 9.8, y: 0 } });
    click('calibrate');
    Socket.last.onmessage();
    click('drive');
    Socket.last.onmessage();
    for (let i = 0; i < 12; i++) {
        now += 16;
        listeners.devicemotion({
            accelerationIncludingGravity: { x: 8, y: -5 },
        });
    }
    timer();
    assert(Socket.last.messages.at(-1).steer > 0.18);
    Socket.last.onmessage();
    element('gas').onpointerdown({ preventDefault() {}, pointerId: 1 });
    assert.equal(Socket.last.messages.at(-1).gas, true);
    element('gas').onpointercancel();
    assert.equal(Socket.last.messages.at(-1).gas, false);
    Socket.last.onmessage();
    now += 600;
    timer();
    assert.equal(
        Socket.last.messages.at(-1).armed,
        false,
        'stale sensor disarms',
    );
    listeners.devicemotion({ accelerationIncludingGravity: { x: 9.8, y: 0 } });
    Socket.last.onmessage();
    element('drive').onclick();
    Socket.last.onmessage();
    listeners.blur();
    assert.equal(Socket.last.messages.at(-1).armed, false, 'blur disarms');
    listeners.orientationchange();
    assert.equal(element('drive').disabled, true);
    Socket.last.close();
    now += 1000;
    await element('connect').onclick();
    Socket.last.readyState = 0;
    timer();
    assert.equal(
        Socket.last.readyState,
        0,
        'old acknowledgement timeout must not close a new handshake',
    );
    Socket.last.readyState = 1;
    Socket.last.onopen();
    Socket.last.onclose({ reason: 'Windows rejected keyboard input.' });
    assert.match(
        element('status').textContent,
        /Windows rejected keyboard input/,
    );
    await click('connect');
    Socket.last.onopen();
    Socket.last.onmessage();
    listeners.deviceorientation({ beta: 0, gamma: -80 });
    click('calibrate');
    Socket.last.onmessage();
    click('drive');
    Socket.last.onmessage();
    assert.match(element('sensor').textContent, /Orientation sensor ready/);
    for (let i = 0; i < 12; i++) {
        now += 16;
        listeners.deviceorientation({ beta: -30, gamma: -80 });
    }
    timer();
    assert(
        Socket.last.messages.at(-1).steer > 0.18,
        'orientation fallback steers',
    );
    Socket.last.onmessage();
    listeners.devicemotion({ accelerationIncludingGravity: { x: -9.8, y: 0 } });
    assert.match(
        element('sensor').textContent,
        /Orientation/,
        'source cannot change after calibration',
    );
    now += 600;
    timer();
    click('calibrate');
    assert.equal(
        element('drive').disabled,
        true,
        'stale calibration must disable Drive',
    );
    Socket.last.close();
    await click('connect');
    Socket.last.onopen();
    Socket.last.onmessage();
    listeners.devicemotion({ accelerationIncludingGravity: { x: 0, y: 9.81 } });
    click('calibrate');
    Socket.last.onmessage();
    for (const sign of [-1, 1]) {
        let previous = 0;
        for (const degrees of [2, 10, 25, 45]) {
            const angle = (sign * degrees * Math.PI) / 180;
            for (let i = 0; i < 40; i++) {
                now += 16;
                listeners.devicemotion({
                    accelerationIncludingGravity: {
                        x: Math.sin(angle) * 9.81,
                        y: Math.cos(angle) * 9.81,
                    },
                });
            }
            Socket.last.onmessage();
            timer();
            const strength = Math.abs(Socket.last.messages.at(-1).steer);
            if (degrees === 2) assert.equal(strength, 0);
            else {
                assert(strength > previous, 'larger angle increases strength');
                assert.equal(
                    Math.sign(Socket.last.messages.at(-1).steer),
                    sign,
                );
            }
            if (degrees === 45) assert(strength > 0.99);
            previous = strength;
        }
    }
    assert.match(element('reading').textContent, /100%/);
    Socket.last.close();
    await click('connect');
    Socket.last.onopen();
    Socket.last.onmessage();
    listeners.devicemotion({ accelerationIncludingGravity: { x: 0, y: 9.81 } });
    click('calibrate');
    Socket.last.onmessage();
    for (let i = 0; i < 20; i++) {
        now += 16;
        listeners.devicemotion({
            accelerationIncludingGravity: { x: 3, y: 9.81 },
            acceleration: { x: 3, y: 0 },
        });
    }
    timer();
    assert.equal(
        Socket.last.messages.at(-1).steer,
        0,
        'linear acceleration is removed',
    );
    Socket.last.close();
    await click('connect');
    Socket.last.onopen();
    Socket.last.onmessage();
    listeners.devicemotion({ accelerationIncludingGravity: { x: 0, y: 9.81 } });
    listeners.deviceorientation({ beta: 90, gamma: 0 });
    assert.match(
        element('sensor').textContent,
        /Orientation/,
        'prefer orientation before calibration',
    );
    for (let i = 0; i < 10; i++) {
        now += 16;
        listeners.deviceorientation({ beta: 45, gamma: i * 4 });
    }
    click('calibrate');
    assert.equal(element('drive').disabled, true);
    assert.match(element('status').textContent, /Hold the phone still/);
    for (let i = 0; i < 25; i++) {
        now += 16;
        listeners.deviceorientation({ beta: 90, gamma: 0 });
    }
    click('calibrate');
    assert.equal(
        element('drive').disabled,
        false,
        'stable calibration recovers',
    );
    Socket.last.onmessage();
    click('drive');
    const live = Socket.last;
    now += 400;
    timer();
    assert.equal(
        live.readyState,
        1,
        'brief ACK delay must not close the connection',
    );
    assert.equal(live.messages.at(-1).armed, false, 'delay must release input');
    assert.equal(element('gas').disabled, true);
    live.onmessage({ data: 'ok' });
    assert.match(element('status').textContent, /recovered/);
    assert.equal(
        live.messages.at(-1).armed,
        false,
        'recovery must not auto-arm',
    );
    click('drive');
    live.onmessage({ data: 'paused' });
    assert.equal(
        live.messages.at(-1).armed,
        false,
        'server watchdog pause must disarm',
    );
    element('range').value = '70';
    element('deadzone').value = '2';
    element('range').oninput();
    assert.equal(element('range-value').textContent, '70°');
    assert.equal(element('deadzone-value').textContent, '2°');
    assert.equal(
        live.messages.at(-1).armed,
        false,
        'tuning must pause driving',
    );
    live.close();
    now += 1001;
    timer();
    await new Promise((resolve) => setImmediate(resolve));
    assert.notEqual(
        Socket.last,
        live,
        'dropped connection should reconnect automatically',
    );
    Socket.last.onopen();
    assert.equal(
        element('drive').disabled,
        true,
        'reconnect requires calibration',
    );
    assert.equal(Socket.last.messages.at(-1).armed, false);
    console.log(
        'PASS: real HTML button defaults, missing/null/flat sensors, calibration, orientation fallback, steering, pedals, sensor timeout, reconnect, errors.',
    );
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
