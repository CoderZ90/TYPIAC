const assert = require('node:assert/strict');
require('../web/wheel-filter.js');
const rms = (xs) => Math.sqrt(xs.reduce((s, x) => s + x * x, 0) / xs.length);
const filter = new WheelFilter();
filter.sample(20, 0);
const before = [],
    after = [];
for (let i = 1; i <= 600; i++) {
    const noise = 1.2 * Math.sin(i * 1.7) + 0.5 * Math.sin(i * 0.9);
    const output = filter.sample(20 + noise, (i * 1000) / 60);
    if (i > 60) {
        before.push(noise);
        after.push(output - 20);
    }
}
assert(
    rms(after) < rms(before) * 0.5,
    'stationary jitter should be reduced by at least half',
);
const responseTimes = [];
for (const rate of [30, 60, 120]) {
    const f = new WheelFilter();
    for (let i = 0; i < rate; i++) f.sample(0, (i * 1000) / rate);
    let response = null;
    for (let i = 0; i < rate; i++) {
        const value = f.sample(30, 1000 + (i * 1000) / rate);
        if (response === null && value >= 27) response = (i * 1000) / rate;
    }
    assert(
        response !== null && response <= 180,
        'fast turns should reach 90% within 180ms',
    );
    assert(Math.abs(f.angle - 30) < 0.05);
    responseTimes.push(response);
}
const spike = new WheelFilter();
for (let i = 0; i < 20; i++) spike.sample(15, i * 16);
assert(
    Math.abs(spike.sample(90, 320) - 15) < 0.001,
    'single outlier must not jerk steering',
);
assert(Math.abs(spike.sample(15, 336) - 15) < 0.001);
const wrap = new WheelFilter();
for (let i = 0; i < 20; i++) wrap.sample(179, i * 16);
const value = wrap.sample(-179, 320);
assert(
    Math.abs(value - 179) < 3,
    'crossing 180 degrees must not jump a full turn',
);
assert(Number.isFinite(wrap.sample(NaN, 336)));
assert.equal(
    wrap.sample(10, 2000),
    10,
    'resume after a long pause resets old filter state',
);
console.log(
    `PASS: synthetic jitter RMS ${rms(before).toFixed(3)}° → ${rms(after).toFixed(3)}°; 90% step response at 30/60/120Hz: ${responseTimes.map((x) => Math.round(x)).join('/')}ms; spike rejection, angle wrap, stale reset.`,
);
