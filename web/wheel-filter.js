"use strict";
// Angle-domain filter: reject single-sample spikes, suppress small hand tremors,
// and increase bandwidth during deliberate turns. All timing is in seconds.
globalThis.WheelFilter = class WheelFilter {
    constructor() {
        this.reset();
    }
    reset() {
        this.time = null;
        this.raw = null;
        this.angle = 0;
        this.speed = 0;
        this.samples = [];
    }
    sample(degrees, milliseconds) {
        if (!Number.isFinite(degrees) || !Number.isFinite(milliseconds))
            return this.angle;
        if (this.time === null || milliseconds - this.time > 250) {
            this.time = milliseconds;
            this.raw = degrees;
            this.angle = degrees;
            this.speed = 0;
            this.samples = [degrees];
            return degrees;
        }
        const dt = (milliseconds - this.time) / 1000;
        if (dt <= 0) return this.angle;
        const unwrapped =
            this.raw + ((((degrees - this.raw + 540) % 360) + 360) % 360) - 180;
        this.samples.push(unwrapped);
        if (this.samples.length > 3) this.samples.shift();
        const sorted = [...this.samples].sort((a, b) => a - b);
        const median = sorted.length < 3 ? this.raw : sorted[1];
        const alpha = (cutoff) => 1 - Math.exp(-2 * Math.PI * cutoff * dt);
        const velocity = (median - this.raw) / dt;
        this.speed += alpha(5) * (velocity - this.speed);
        const cutoff = 2.5 + 0.045 * Math.abs(this.speed);
        this.angle += alpha(cutoff) * (median - this.angle);
        this.raw = median;
        this.time = milliseconds;
        return this.angle;
    }
};
