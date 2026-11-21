"""Dependency-free protocol integration test. Never injects keyboard input."""
import base64
import json
import os
from pathlib import Path
import re
import socket
import ssl
import struct
import subprocess
import threading
import time
import urllib.request
import urllib.error

ROOT = Path(__file__).resolve().parents[1]
lines = []
process = subprocess.Popen([str(ROOT / 'target/release/phone-wheel.exe'), '--dry-run'], cwd=ROOT,
                           stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
threading.Thread(target=lambda: [lines.append(line) for line in process.stdout], daemon=True).start()
context = ssl._create_unverified_context()  # Only the local test receiver's generated certificate.

def connect(token):
    sock = context.wrap_socket(socket.create_connection(('127.0.0.1', 8443), timeout=3), server_hostname='localhost')
    key = base64.b64encode(os.urandom(16)).decode()
    sock.sendall((f'GET /ws?token={token} HTTP/1.1\r\nHost: localhost:8443\r\n'
                  f'Upgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: {key}\r\n'
                  'Sec-WebSocket-Version: 13\r\n\r\n').encode())
    response = b''
    while b'\r\n\r\n' not in response:
        response += sock.recv(4096)
    return sock, response.split(b'\r\n')[0]

def send(sock, value):
    data = json.dumps(value).encode()
    mask = os.urandom(4)
    assert len(data) < 126
    sock.sendall(bytes([0x81, 0x80 | len(data)]) + mask + bytes(b ^ mask[i % 4] for i, b in enumerate(data)))

def wait_for(predicate):
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        if predicate(): return
        time.sleep(.03)
    raise AssertionError('Timed out; receiver output:\n' + ''.join(lines))

try:
    wait_for(lambda: re.search(r'https://[^\s]+/#([0-9a-f]+)', ''.join(lines)))
    token = re.search(r'https://[^\s]+/#([0-9a-f]+)', ''.join(lines))[1]
    for path in ['/', '/controller.js']:
        with urllib.request.urlopen(f'https://127.0.0.1:8443{path}', context=context) as response:
            assert response.headers['Cache-Control'] == 'no-store', 'phone must receive updated controls'
    try:
        urllib.request.urlopen('https://127.0.0.1:8443/connection-status?token=expired', context=context)
        raise AssertionError('expired link should be rejected')
    except urllib.error.HTTPError as error:
        assert error.code == 401
        assert b'expired' in error.read()
    duplicate = subprocess.run([str(ROOT / 'target/release/phone-wheel.exe'), '--dry-run'], cwd=ROOT,
                               capture_output=True, text=True, timeout=5)
    assert duplicate.returncode != 0
    assert 'already running' in duplicate.stderr
    assert 'https://' not in duplicate.stdout, 'failed startup must not advertise a pairing link'
    bad, status = connect('wrong'); assert b'401' in status; bad.close()
    first, status = connect(token); assert b'101' in status
    second, status = connect(token); assert b'409' in status; second.close()
    send(first, dict(steer=-1, gas=True, brake=False, armed=True))
    assert b'ok' in first.recv(1024)
    wait_for(lambda: 'LEFT down' in ''.join(lines) and 'GAS down' in ''.join(lines))
    wait_for(lambda: 'LEFT up' in ''.join(lines) and 'GAS up' in ''.join(lines))
    first.close()
    third, status = connect(token); assert b'101' in status
    send(third, dict(steer=1, gas=True, brake=True, armed=True)); third.recv(1024)
    wait_for(lambda: 'RIGHT down' in ''.join(lines) and 'BRAKE down' in ''.join(lines))
    send(third, dict(steer=0, gas=False, brake=False, armed=False)); third.recv(1024)
    wait_for(lambda: 'RIGHT up' in ''.join(lines) and 'BRAKE up' in ''.join(lines))
    send(third, dict(steer=5, gas=True, brake=False, armed=True))
    time.sleep(.15); third.close()
    fourth, status = connect(token); assert b'101' in status
    send(fourth, {'invalid': True}); time.sleep(.15); fourth.close()
    fifth, status = connect(token); assert b'101' in status; fifth.close()
    print('PASS: TLS, authentication, exclusive controller, commands, watchdog release, stop, invalid input, reconnect.')
finally:
    process.terminate()
    process.wait(timeout=5)

# Exercise driving-mode connection and heartbeats without arming or injecting keys.
lines.clear()
process = subprocess.Popen([str(ROOT / 'target/release/phone-wheel.exe')], cwd=ROOT,
                           stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
threading.Thread(target=lambda: [lines.append(line) for line in process.stdout], daemon=True).start()
try:
    wait_for(lambda: re.search(r'https://[^\s]+/#([0-9a-f]+)', ''.join(lines)))
    token = re.search(r'https://[^\s]+/#([0-9a-f]+)', ''.join(lines))[1]
    with urllib.request.urlopen(f'https://127.0.0.1:8443/connection-status?token={token}', context=context) as response:
        assert response.read() == b'Driving mode'
    driving, status = connect(token); assert b'101' in status
    for _ in range(60):
        send(driving, dict(steer=0, gas=False, brake=False, armed=False))
        assert b'ok' in driving.recv(1024)
        time.sleep(1 / 60)
    driving.close()
    print('PASS: driving-mode pairing and 60 neutral heartbeats; no keyboard input injected.')
finally:
    process.terminate()
    process.wait(timeout=5)
