'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');

test('v3.5.0 settings.normalize clears stale ownOuts whenever ownMode is system', () => {
  const { normalize } = require('../../windows/settings.js');
  const norm = normalize({
    audio: { ownMode: 'system', ownOuts: [{ id: 'stale-speaker', vol: 1, delay: 0 }] },
  });
  assert.equal(norm.audio.ownMode, 'system');
  assert.deepEqual(norm.audio.ownOuts, []);
});

test('v3.5.0 before-quit cleanly closes OwnSound and disables active VDD', () => {
  const main = fs.readFileSync(path.join(ROOT, 'windows', 'mesh', 'main.js'), 'utf8');
  const own = fs.readFileSync(path.join(ROOT, 'shared', 'own-sound.js'), 'utf8');
  assert.match(own, /close\(\)\s*\{\s*this\._stop\(\);/);
  assert.match(main, /ownSound\.close\(\)/);
  assert.match(main, /vdd\.state\.on\)\s*vdd\.setOn\(false\)/);
});

test('v3.5.0 phone keyboard fix in Web.kt and remote.js', () => {
  const webKt = fs.readFileSync(path.join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'twindesk', 'android', 'Web.kt'), 'utf8');
  const remoteJs = fs.readFileSync(path.join(ROOT, 'android', 'app', 'src', 'main', 'assets', 'web', 'remote.js'), 'utf8');
  assert.match(webKt, /requestFocusFromTouch\(\)/);
  assert.match(webKt, /postDelayed\(/);
  assert.match(remoteJs, /kbdBar\.offsetHeight/);
  assert.doesNotMatch(remoteJs, /\$\('b-kbd'\)\.addEventListener\('pointerdown'/);
});

test('v3.5.0 Remote Mouse-style Media, Browser/TV & Numpad remotes wired in Android', () => {
  const remoteKt = fs.readFileSync(path.join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'twindesk', 'android', 'Remote.kt'), 'utf8');
  const mainKt = fs.readFileSync(path.join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'twindesk', 'android', 'MainActivity.kt'), 'utf8');
  const remoteHtml = fs.readFileSync(path.join(ROOT, 'android', 'app', 'src', 'main', 'assets', 'web', 'remote.html'), 'utf8');
  const remoteJs = fs.readFileSync(path.join(ROOT, 'android', 'app', 'src', 'main', 'assets', 'web', 'remote.js'), 'utf8');

  for (const mode of ['media', 'browser', 'numpad']) {
    assert.ok(remoteKt.includes(`"${mode}"`), `Remote.kt accepts ${mode}`);
    assert.ok(mainKt.includes(`open("${mode}")`), `MainActivity.kt exposes ${mode}`);
    assert.ok(remoteHtml.includes(`id="${mode}-view"`), `remote.html has #${mode}-view`);
    assert.ok(remoteHtml.includes(`data-mode="${mode}"`), `remote.html mode-bar has ${mode}`);
  }
  assert.ok(remoteHtml.includes('id="mini-pad"'), 'Browser remote has mini touchpad');
  assert.ok(remoteJs.includes("TD.event(`mode:${m}`)"), 'Mode switcher notifies RemoteActivity');
});

test('v3.5.0 PhoneBridge backs off failed wireless ADB retries and rate-limits ADB_ENABLE', () => {
  for (const rel of [['windows', 'mesh', 'phone-bridge.js'], ['windows', 'phone-bridge.js']]) {
    const src = fs.readFileSync(path.join(ROOT, ...rel), 'utf8');
    assert.match(src, /this\.nextStepAt\s*=\s*Date\.now\(\)\s*\+\s*waitMs/);
    assert.match(src, /lastAdbEnableAt/);
  }
});

test('v3.5.0 samsung-dex supports One UI 9 DesktopModeTile as well as One UI 6/7 new_dex', async () => {
  const { queryDex, setDex, DEX_TILE } = require('../samsung-dex.js');
  const calls = [];
  const fakeAdb = {
    async shell(serial, cmd) {
      calls.push(cmd);
      if (cmd === 'settings get system new_dex') return { code: 0, out: 'null\n' };
      if (cmd.includes('dumpsys activity service')) return { code: 0, out: 'QSTile$State[spec=custom(com.sec.android.app.launcher/com.honeyspace.dexservice.DesktopModeTile),label=DeX,state=1]' };
      return { code: 0, out: '' };
    },
  };
  const st = await queryDex(fakeAdb, 'R52W903XL4D');
  assert.deepEqual(st, { supported: true, mode: 'tile', active: false });
  const r = await setDex(fakeAdb, 'R52W903XL4D', true, st);
  assert.equal(r.ok, true);
  assert.equal(r.active, true);
  assert.ok(calls.some((c) => c === `cmd statusbar click-tile ${DEX_TILE}`));
});

test('v3.5.1 PhoneDriveMesh mounts multiple Android devices simultaneously with independent drives', async () => {
  const { EventEmitter } = require('events');
  const { PhoneDriveMesh } = require('../phonedrive-mesh.js');
  let nextLetter = 0;
  const letters = ['Z:', 'Y:'];
  class FakeDrive extends EventEmitter {
    constructor({ phone }) {
      super();
      this.phone = phone;
      this.mountPath = '';
      this.volume = phone.name;
    }
    async mount() { this.mountPath = letters[nextLetter++]; this.emit('change'); }
    async unmount() { this.mountPath = ''; this.emit('change'); }
    async stop() { this.mountPath = ''; }
    shutdown() { this.mountPath = ''; }
    get view() { return { mounted: this.mountPath, busy: '', message: '', via: 'wifi' }; }
  }
  const u1 = { id: 's24', link: { current: { deviceId: 's24', name: "Manan's S24", os: 'android' } }, bridge: {}, phone: { name: "Manan's S24" } };
  const u2 = { id: 'tab', link: { current: { deviceId: 'tab', name: "Manan's Tab S6 Lite", os: 'android' } }, bridge: {}, phone: { name: "Manan's Tab S6 Lite" } };
  const phones = { byId: new Map([['s24', u1], ['tab', u2]]), active: u1, unit: (id) => (id === 's24' ? u1 : id === 'tab' ? u2 : u1) };
  const mesh = new PhoneDriveMesh({ PhoneDrive: FakeDrive, adb: {}, phones });
  await mesh.mount('s24');
  await mesh.mount('tab');
  const v = mesh.view;
  assert.equal(v.anyMounted, true);
  assert.equal(v.drives.length, 2);
  assert.equal(v.drives.find((d) => d.id === 's24').mounted, 'Z:');
  assert.equal(v.drives.find((d) => d.id === 'tab').mounted, 'Y:');
  await mesh.unmount('s24');
  assert.equal(mesh.view.drives.find((d) => d.id === 's24').mounted, '');
  assert.equal(mesh.view.drives.find((d) => d.id === 'tab').mounted, 'Y:');
});
