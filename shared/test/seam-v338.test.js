'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');

test('v3.3.8 Remote trackpad top button bars allow horizontal touch scrolling', () => {
  const css = fs.readFileSync(path.join(ROOT, 'android/app/src/main/assets/web/remote.css'), 'utf8');
  const js = fs.readFileSync(path.join(ROOT, 'android/app/src/main/assets/web/remote.js'), 'utf8');

  assert.match(css, /#keys button\s*\{[^}]*touch-action:\s*pan-x/);
  assert.match(css, /#mods button\s*\{[^}]*touch-action:\s*pan-x/);
  assert.match(js, /b\.addEventListener\('mousedown', \(e\) => e\.preventDefault\(\)\)/);
  assert.doesNotMatch(js, /b\.addEventListener\('pointerdown', \(e\) => e\.preventDefault\(\)\)/);
});

test('v3.3.8 Wired auto-starts New Samsung DeX on USB tablet connect and exits on unplug', async () => {
  const settings = require('../../windows/settings.js');
  assert.equal(settings.normalize({}).phone.autoDex, true);
  assert.equal(settings.normalize({ phone: { autoDex: false } }).phone.autoDex, false);

  const { Wired } = require('../../windows/mesh/wired.js');
  const calls = [];
  const fakeAdb = {
    available: false,
    async shell(serial, cmd) {
      calls.push([serial, cmd]);
      if (cmd === 'getprop ro.build.characteristics') return { code: 0, out: serial === 'R52W903XL4D' ? 'tablet\n' : 'nosdcard\n' };
      if (cmd === 'settings get system new_dex') return { code: 0, out: serial === 'R52W903XL4D' ? '0\n' : 'null\n' };
      if (cmd === 'getprop ro.serialno') return { code: 0, out: 'R52W903XL4D\n' };
      return { code: 0, out: '' };
    },
  };
  const fakePeer = new EventEmitter();
  fakePeer.all = () => [];
  const wired = new Wired({
    adb: fakeAdb,
    raw: {},
    peer: fakePeer,
    getId: () => 'pc1',
    getName: () => 'Laptop',
    autoDex: () => true,
  });
  try {
    // Phone should NOT trigger New DeX
    await wired._maybeStartDex('RZGYB048ALY');
    assert.ok(!calls.some(([, c]) => c.includes('new_dex 1')));

    // Samsung tablet over USB starts New DeX
    await wired._maybeStartDex('R52W903XL4D');
    assert.ok(calls.some(([s, c]) => s === 'R52W903XL4D' && c === 'settings put system new_dex 1'));
    assert.equal(wired.dexStarted.has('R52W903XL4D'), true);

    // Unplugging USB exits New DeX cleanly via remaining Wi-Fi ADB serial
    await wired._maybeStopDex('R52W903XL4D', [{ serial: '192.168.178.32:5555', state: 'device' }]);
    assert.ok(calls.some(([s, c]) => s === '192.168.178.32:5555' && c === 'settings put system new_dex 0'));
    assert.equal(wired.dexStarted.has('R52W903XL4D'), false);
  } finally {
    wired.stop();
  }
});
