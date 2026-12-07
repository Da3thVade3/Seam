'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const ROOT = path.resolve(__dirname, '..', '..');
const { DevLocal } = require('../devlocal.js');
const { DevCtl } = require('../devctl.js');

test('DevLocal exposes restart and shutdown capabilities and handles do()', () => {
  const local = new DevLocal();
  const can = local.can();
  assert.equal(typeof can.restart, 'boolean');
  assert.equal(typeof can.shutdown, 'boolean');
  if (process.platform === 'win32' || process.platform === 'darwin') {
    assert.equal(can.restart, true);
    assert.equal(can.shutdown, true);
  }
});

test('DevCtl allows restart and shutdown in dev.state and dev.do', async () => {
  const sent = [];
  const link = new EventEmitter();
  link.send = (m) => sent.push(m);
  const called = [];
  const local = {
    can: () => ({ ring: true, lock: true, sleep: true, restart: true, shutdown: true }),
    state: async () => ({ ringing: false }),
    do: async (c) => called.push(c.do),
    stop: () => {},
  };
  const ctl = new DevCtl({ link, local, version: '3.3.6' });
  link.emit('welcome');
  link.emit('dev.state', { can: { lock: true, sleep: true, restart: true, shutdown: true }, ringing: false });
  assert.equal(ctl.view.can.restart, true);
  assert.equal(ctl.view.can.shutdown, true);

  await ctl.do({ do: 'restart' });
  await ctl.do({ do: 'shutdown' });
  assert.ok(sent.some((m) => m.t === 'dev.do' && m.do === 'restart'));
  assert.ok(sent.some((m) => m.t === 'dev.do' && m.do === 'shutdown'));

  link.emit('dev.do', { do: 'restart' });
  link.emit('dev.do', { do: 'shutdown' });
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(called, ['restart', 'shutdown']);
  ctl.stop();
});

test('Android Remote HTML/JS has visible typing bar, pinned modifiers, shortcuts, and power drawer', () => {
  const html = fs.readFileSync(path.join(ROOT, 'android/app/src/main/assets/web/remote.html'), 'utf8');
  const js = fs.readFileSync(path.join(ROOT, 'android/app/src/main/assets/web/remote.js'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'android/app/src/main/assets/web/remote.css'), 'utf8');

  // Exactly one #kbd inside visible #kbd-bar (no off-screen duplicate)
  assert.equal((html.match(/id="kbd"/g) || []).length, 1);
  assert.ok(html.includes('id="kbd-bar"'));
  assert.ok(html.includes('id="mods"'));
  assert.ok(html.includes('id="b-power"'));
  assert.ok(html.includes('id="power-sheet"'));
  assert.ok(!css.includes('left: -1000px'));

  // Pinned modifiers (Ctrl, Shift, Alt, Win, Start) + Peer nav + Power sheet + beforeinput Backspace
  assert.ok(js.includes("['Ctrl', 'ControlLeft', true]"));
  assert.ok(js.includes("['Shift', 'ShiftLeft', true]"));
  assert.ok(js.includes("['Alt', 'AltLeft', true]"));
  assert.ok(js.includes("['Win', 'MetaLeft', true]"));
  assert.ok(js.includes("deleteContentBackward"));
  assert.ok(js.includes("addConfirmBtn('restart'"));
  assert.ok(js.includes("addConfirmBtn('shutdown'"));
  assert.ok(js.includes("opts.target === 'peer'"));
});

test('Android Kotlin wires IME insets for pad mode, peer remote input, and peer dev controls', () => {
  const remoteKt = fs.readFileSync(path.join(ROOT, 'android/app/src/main/java/com/twindesk/android/Remote.kt'), 'utf8');
  const peerKt = fs.readFileSync(path.join(ROOT, 'android/app/src/main/java/com/twindesk/android/Peer.kt'), 'utf8');
  const inputKt = fs.readFileSync(path.join(ROOT, 'android/app/src/main/java/com/twindesk/android/Input.kt'), 'utf8');
  const peerUiKt = fs.readFileSync(path.join(ROOT, 'android/app/src/main/java/com/twindesk/android/PeerUi.kt'), 'utf8');
  const mainKt = fs.readFileSync(path.join(ROOT, 'android/app/src/main/java/com/twindesk/android/MainActivity.kt'), 'utf8');

  assert.ok(remoteKt.includes('val needsIme = mode == "pad" || mode == "voice"'));
  assert.ok(remoteKt.includes('intent.getStringExtra("target") == "peer"'));
  assert.ok(peerKt.includes('"remote", "dev"'));
  assert.ok(peerKt.includes('private fun peerRemoteIn('));
  assert.ok(inputKt.includes('fun webKey('));
  assert.ok(inputKt.includes('fun typeText('));
  assert.ok(peerUiKt.includes('fun PeerControlsCard('));
  assert.ok(mainKt.includes('Tab.Remote -> p.can("trackpad") || p.can("remote")'));
  assert.ok(mainKt.includes('can.optBoolean("restart")'));
  assert.ok(mainKt.includes('can.optBoolean("shutdown")'));
});

test('UhidMouse builds valid 7-byte HID reports, accumulates fractions, and destroys cleanly', () => {
  const { UhidMouse, getUhidMouse, DESCRIPTOR, ID } = require('../uhidmouse.js');
  assert.equal(ID, 2);
  assert.ok(Buffer.isBuffer(DESCRIPTOR) && DESCRIPTOR.length > 50);

  const created = [];
  const inputs = [];
  const destroyed = [];
  const ctl = {
    uhidCreate: (...a) => created.push(a),
    uhidInput: (id, buf) => inputs.push([id, Buffer.from(buf)]),
    uhidDestroy: (id) => destroyed.push(id),
  };

  const m = getUhidMouse(ctl, true);
  assert.ok(m instanceof UhidMouse);

  // Fractional deltas accumulate cleanly before sending
  m.move(0.4, -0.4);
  assert.equal(inputs.length, 0);
  m.move(0.7, -0.7);
  assert.equal(created.length, 1);
  assert.equal(inputs.length, 1);
  assert.equal(inputs[0][1].length, 7);
  assert.equal(inputs[0][1].readInt16LE(1), 1);
  assert.equal(inputs[0][1].readInt16LE(3), -1);

  // Buttons (left = 0x01, right = 0x02) + release
  m.button(0, true);
  m.button(1, true);
  assert.equal(inputs[inputs.length - 1][1][0], 0x03);
  m.release();
  assert.equal(inputs[inputs.length - 1][1][0], 0x00);

  // Wheel (vertical + horizontal)
  m.wheel(2, -3);
  assert.equal(inputs[inputs.length - 1][1].readInt8(5), -3);
  assert.equal(inputs[inputs.length - 1][1].readInt8(6), 2);

  // Entry-edge snapping slams the hardware cursor to the entry edge
  const beforeSnap = inputs.length;
  m.snapEdge('left', { w: 2000, h: 1200 }, 0.5);
  assert.ok(inputs.length > beforeSnap);
  assert.equal(inputs[beforeSnap][1].readInt16LE(1), -4000);
  assert.equal(inputs[beforeSnap][1].readInt16LE(3), -4000);

  // Toggling off destroys the UHID mouse
  assert.equal(getUhidMouse(ctl, false), null);
  assert.deepEqual(destroyed, [2]);

  // Fallback Pointer.kt uses crisp white One UI style cursor instead of solid black
  const pointerKt = fs.readFileSync(path.join(ROOT, 'android/app/src/main/java/com/twindesk/android/Pointer.kt'), 'utf8');
  assert.ok(pointerKt.includes('color = Color.WHITE'));
  assert.ok(pointerKt.includes('setShadowLayer'));
});

test('Double audio is prevented when standalone Laptop Sound and Screen viewer run together', () => {
  const viewerJs = fs.readFileSync(path.join(ROOT, 'android/app/src/main/assets/web/viewer.js'), 'utf8');
  const webKt = fs.readFileSync(path.join(ROOT, 'android/app/src/main/java/com/twindesk/android/Web.kt'), 'utf8');
  const syscapJs = fs.readFileSync(path.join(ROOT, 'windows/syscapture.js'), 'utf8');
  assert.ok(viewerJs.includes('audio.muted = !sound || !streamAudio || macSound;'));
  assert.ok(webKt.includes('"macSound" to (core.macSound.playing || core.sync.get("audio", "in"))'));
  assert.ok(syscapJs.includes('if (stopping) await stopping.catch'));
  assert.ok(syscapJs.includes('if (sock !== s) return;'));
});


