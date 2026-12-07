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
