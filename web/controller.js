"use strict";
const $ = (id) => document.getElementById(id);
let socket,
    raw = null,
    center = null,
    filtered = 0,
    armed = false,
    gas = false,
    brake = false;
let sensorAt = 0,
    sentAt = 0,
    awaitingAck = false,
    wakeLock;
const angleFilter = new WheelFilter();
let calibrationSamples = [];
let sensorSource = null,
    sensorProblem =
        "No sensor readings yet. In Android Chrome, allow Motion sensors in Settings → Site settings, then reload this page.";
let token = "";
let wantConnection = false, retryAt = 0, retryCount = 0, connecting = false, slow = false;
let steeringRange = 45, deadZone = 3;
try {
    $("pairing").value = localStorage.getItem("phone-wheel-pairing") || "";
    const settings = JSON.parse(localStorage.getItem("phone-wheel-settings") || '{}');
    if (Number.isFinite(settings.range)) steeringRange = Math.max(30, Math.min(90, settings.range));
    if (Number.isFinite(settings.deadzone)) deadZone = Math.max(1, Math.min(6, settings.deadzone));
} catch {
    /* storage may be blocked */
}
$("setup").open = !$("pairing").value;
$("range").value = steeringRange; $("deadzone").value = deadZone;
function updateSettings() {
    $("range-value").textContent = `${steeringRange}°`;
    $("deadzone-value").textContent = `${deadZone}°`;
}
updateSettings();
function driveState() {
    $("gas").disabled = $("brake").disabled = !armed;
    $("drive-state").textContent = armed ? "Driving" : "Standby";
}
function queueReconnect() {
    if (!wantConnection || document.hidden || retryCount >= 5) return;
    retryAt = performance.now() + Math.min(5000, 1000 * 2 ** retryCount++);
    $("connection").textContent = "Reconnecting";
}
const say = (text) => {
    $("status").textContent = text;
};
function stop(message = "Stopped. Tap Drive when ready.") {
    armed = gas = brake = false;
    driveState();
    $("gas").classList.remove("pressed");
    $("brake").classList.remove("pressed");
    send(true);
    say(message);
}
function send(force = false) {
    if (socket?.readyState !== WebSocket.OPEN) return;
    if (!force && (awaitingAck || socket.bufferedAmount > 1024)) return;
    const fresh = performance.now() - sensorAt < 500;
    socket.send(
        JSON.stringify({
            steer: fresh ? filtered : 0,
            gas,
            brake,
            armed: armed && fresh,
        }),
    );
    if (!awaitingAck) sentAt = performance.now();
    awaitingAck = true;
}
function readTilt(x, y, source) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    // Keep one coordinate source per connection so fallback cannot jump the wheel.
    if (sensorSource && sensorSource !== source) {
        // Prefer the phone/browser's fused orientation before calibration, then
        // lock the source so it cannot change underneath an active steering wheel.
        if (source !== "Orientation" || center !== null) return;
        angleFilter.reset();
        calibrationSamples = [];
    }
    if (Math.hypot(x, y) < 0.3) {
        raw = null;
        sensorProblem =
            "Phone is too flat. Lift it upright with the screen facing you, like a steering wheel.";
        $("sensor").textContent = "Lift phone upright";
        if (armed) stop(sensorProblem);
        return;
    }
    sensorSource = source;
    raw = (Math.atan2(x, y) * 180) / Math.PI;
    sensorAt = performance.now();
    calibrationSamples.push({ angle: raw, time: sensorAt });
    calibrationSamples = calibrationSamples.filter(
        (sample) => sensorAt - sample.time <= 250,
    );
    const smoothAngle = angleFilter.sample(raw, sensorAt);
    sensorProblem = "";
    $("sensor").textContent = `${source} sensor ready`;
    if (center === null) return;
    const delta = ((((smoothAngle - center + 540) % 360) + 360) % 360) - 180;
    // Separate measured angle from output strength; let the player tune travel.
    const magnitude = Math.pow(
        Math.max(0, Math.min(1, (Math.abs(delta) - deadZone) / (steeringRange - deadZone))),
        1.1,
    );
    const target =
        Math.sign(delta) * magnitude * ($("invert").checked ? -1 : 1);
    filtered = target;
    const displayAngle = delta * ($("invert").checked ? -1 : 1);
    $("wheel").style.transform = `rotate(${Math.max(-100, Math.min(100, displayAngle))}deg)`;
    $("angle").textContent = `${Math.round(displayAngle)}°`;
    const percent = Math.round(Math.abs(filtered) * 100);
    $("strength").textContent = `${percent}%`;
    $("strength-bar").style.transform = `scaleX(${Math.abs(filtered)})`;
    $("reading").textContent = percent
        ? `${filtered < 0 ? "LEFT" : "RIGHT"} · ${percent}%`
        : "NEUTRAL · 0%";
}
window.addEventListener("devicemotion", (event) => {
    const g = event.accelerationIncludingGravity;
    const a = event.acceleration;
    // Remove linear acceleration when supplied, so moving the phone sideways
    // does not look as much like rotating the wheel.
    const linear =
        a && Number.isFinite(a.x) && Number.isFinite(a.y) ? a : { x: 0, y: 0 };
    if (g && Number.isFinite(g.x) && Number.isFinite(g.y))
        readTilt((g.x - linear.x) / 9.81, (g.y - linear.y) / 9.81, "Motion");
});
// Some phones expose orientation but not usable accelerationIncludingGravity.
window.addEventListener("deviceorientation", (event) => {
    if (!Number.isFinite(event.beta) || !Number.isFinite(event.gamma)) return;
    const beta = (event.beta * Math.PI) / 180,
        gamma = (event.gamma * Math.PI) / 180;
    readTilt(-Math.cos(beta) * Math.sin(gamma), Math.sin(beta), "Orientation");
});
async function requestSensors() {
    const apis = [
        globalThis.DeviceMotionEvent,
        globalThis.DeviceOrientationEvent,
    ].filter(Boolean);
    if (!apis.length)
        throw new Error(
            "This browser has no motion sensor API. Open the link in Chrome on Android.",
        );
    const results = await Promise.all(
        apis.map(async (api) => {
            try {
                return (
                    typeof api.requestPermission !== "function" ||
                    (await api.requestPermission()) === "granted"
                );
            } catch {
                return false;
            }
        }),
    );
    if (!results.some(Boolean))
        throw new Error(
            "Motion permission denied. Allow Motion sensors in Chrome Site settings and reload.",
        );
}
async function connect(automatic = false) {
    if (connecting) return;
    if (!window.isSecureContext)
        return say(
            "Motion sensors need HTTPS. Open the https:// address printed on your PC.",
        );
    token = $("pairing").value.trim();
    if (!/^\d{8}$/.test(token))
        return say(
            "Enter the eight-digit pairing code shown on your PC. You only need to enter it once.",
        );
    wantConnection = true; retryAt = 0; connecting = true;
    $("connection").textContent = "Connecting";
    try {
        if (!automatic) { retryCount = 0; await requestSensors(); }
        if (socket) {
            socket.onclose =
                socket.onerror =
                socket.onmessage =
                socket.onopen =
                    null;
            socket.close();
        }
        socket = null;
        awaitingAck = false;
        sentAt = 0;
        armed = gas = brake = false;
        driveState(); slow = false;
        center = null;
        filtered = 0;
        sensorSource = null;
        raw = null;
        sensorAt = 0;
        angleFilter.reset();
        calibrationSamples = [];
        sensorProblem =
            "No sensor readings yet. In Android Chrome, allow Motion sensors in Settings → Site settings, then reload this page.";
        $("sensor").textContent = "Waiting for motion sensor";
        $("drive").disabled = $("calibrate").disabled = true;
        $("connect").disabled = true;
        const status = await fetch(
            `/connection-status?token=${encodeURIComponent(token)}`,
            { cache: "no-store", signal: globalThis.AbortSignal?.timeout?.(5000) },
        );
        const mode = await status.text();
        if (!status.ok) {
            if (status.status === 401) { wantConnection = false; $("setup").open = true; }
            throw new Error(mode);
        }
        try {
            localStorage.setItem("phone-wheel-pairing", token);
        } catch {
            /* connection still works without storage */
        }
        let failure = "";
        socket = new WebSocket(
            `wss://${location.host}/ws?token=${encodeURIComponent(token)}`,
        );
        socket.onopen = () => {
            retryCount = 0; connecting = false;
            $("connection").textContent = "Connected";
            $("setup").open = false;
            awaitingAck = false;
            // Calibration must remain clickable even when sensors are unavailable:
            // its handler explains the problem instead of leaving a disabled dead end.
            $("calibrate").disabled = false;
            say(
                `${mode} connected. Hold your phone upright in landscape and tap Calibrate.`,
            );
            send();
        };
        socket.onmessage = (event) => {
            $("latency").textContent =
                `${Math.round(performance.now() - sentAt)} ms round trip`;
            awaitingAck = false;
            if (event?.data === "paused") {
                slow = false;
                stop("Wi-Fi paused briefly. Controls released; tap Drive when ready.");
                $("connection").textContent = "Paused";
            } else if (slow) {
                slow = false;
                $("connection").textContent = "Connected";
                say("Connection recovered. Tap Drive to resume.");
            }
        };
        socket.onclose = (event) => {
            awaitingAck = false;
            sentAt = 0;
            armed = gas = brake = false;
            driveState(); connecting = false;
            $("connection").textContent = "Offline";
            $("connect").disabled = false;
            $("drive").disabled = $("calibrate").disabled = true;
            $("latency").textContent = "Offline";
            say(
                `${event?.reason || failure || "Connection closed. Check Wi-Fi and reconnect."} Controls released.`,
            );
            $("gas").classList.remove("pressed");
            $("brake").classList.remove("pressed");
            queueReconnect();
        };
        socket.onerror = () => {
            failure =
                "Connection failed. Check PC server, Wi-Fi, and firewall.";
            say(failure);
        };
        try {
            wakeLock = await navigator.wakeLock?.request("screen");
        } catch {
            /* screen wake lock is optional */
        }
    } catch (error) {
        connecting = false;
        $("connect").disabled = false;
        say(error.message);
        $("connection").textContent = "Offline";
        if (automatic) queueReconnect();
    }
}
$("connect").onclick = () => connect();
$("calibrate").onclick = () => {
    if (socket?.readyState !== WebSocket.OPEN)
        return say("Connect to the PC first.");
    stop();
    center = null;
    $("drive").disabled = true;
    if (raw === null || performance.now() - sensorAt > 500)
        return say(
            sensorProblem ||
                "Sensor readings paused. Move the phone gently; if this persists, allow Motion sensors in Chrome Site settings and reload.",
        );
    const offsets = calibrationSamples
        .map(
            (sample) =>
                ((((sample.angle - raw + 540) % 360) + 360) % 360) - 180,
        )
        .sort((a, b) => a - b);
    if (offsets.length >= 4 && offsets.at(-1) - offsets[0] > 4)
        return say(
            "Hold the phone still for a moment, then tap Calibrate again.",
        );
    center = raw + (offsets[Math.floor(offsets.length / 2)] || 0);
    angleFilter.reset();
    angleFilter.sample(center, sensorAt);
    filtered = 0;
    $("wheel").style.transform = "rotate(0deg)";
    $("reading").textContent = "NEUTRAL · 0%";
    $("angle").textContent = "0°"; $("strength").textContent = "0%";
    $("strength-bar").style.transform = "scaleX(0)";
    $("drive").disabled = false;
    say("Center set. Tap Drive, then focus the game on your PC.");
};
$("drive").onclick = () => {
    if (
        center === null ||
        socket?.readyState !== WebSocket.OPEN ||
        slow || document.hidden ||
        performance.now() - sensorAt > 500
    )
        return say("Connect and calibrate with your phone upright first.");
    armed = true;
    wantConnection = true;
    driveState(); $("connection").textContent = "Connected";
    say("Driving. Tilt to steer; hold a pedal.");
    send();
};
$("stop").onclick = () => { retryAt = 0; wantConnection = false; stop(); };
for (const id of ["range", "deadzone"]) {
    $(id).oninput = () => {
        steeringRange = Math.max(30, Math.min(90, Number($("range").value) || 45));
        deadZone = Math.max(1, Math.min(6, Number($("deadzone").value) || 3));
        updateSettings(); filtered = 0;
        try { localStorage.setItem("phone-wheel-settings", JSON.stringify({range: steeringRange, deadzone: deadZone})); } catch {}
        stop("Steering feel updated. Tap Drive when ready.");
    };
}
$("invert").onchange = () => {
    filtered = 0;
    stop("Steering reversed. Tap Drive when ready.");
};
for (const id of ["gas", "brake"]) {
    const button = $(id);
    const release = () => {
        if (id === "gas") gas = false;
        else brake = false;
        button.classList.remove("pressed");
        send(true);
    };
    button.onpointerdown = (event) => {
        event.preventDefault();
        if (!armed) return;
        button.setPointerCapture(event.pointerId);
        if (id === "gas") gas = true;
        else brake = true;
        button.classList.add("pressed");
        send();
    };
    button.onpointerup =
        button.onpointercancel =
        button.onlostpointercapture =
            release;
    button.oncontextmenu = (event) => event.preventDefault();
}
document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
        stop("Paused because the page was hidden.");
        wakeLock?.release();
    } else {
        navigator.wakeLock?.request("screen").then(lock => { wakeLock = lock; }).catch(() => {});
        if (socket?.readyState !== WebSocket.OPEN) queueReconnect();
    }
});
window.addEventListener("pagehide", () => {
    wantConnection = false; retryAt = 0;
    stop();
    socket?.close();
});
window.addEventListener("blur", () => stop());
window.addEventListener("orientationchange", () => {
    stop("Phone orientation changed. Calibrate again.");
    center = null;
    angleFilter.reset();
    calibrationSamples = [];
    $("drive").disabled = true;
});
setInterval(() => {
    if (retryAt && performance.now() >= retryAt && !document.hidden && !connecting) {
        retryAt = 0; void connect(true);
    }
    if (armed && performance.now() - sensorAt > 500)
        stop("Sensor paused. Hold the phone upright, then tap Drive.");
    if (
        socket?.readyState === WebSocket.OPEN &&
        awaitingAck &&
        performance.now() - sentAt > 350 && !slow
    ) {
        slow = true;
        stop("Wi-Fi is slow. Controls paused while the connection recovers.");
        $("connection").textContent = "Paused";
    }
    if (socket?.readyState === WebSocket.OPEN && awaitingAck && performance.now() - sentAt > 5000) socket.close(4000, "Connection lost. Reconnecting.");
    send();
}, 1000 / 60);
