'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');

test('OwnSound never echoes on startup before defId is known and clears ownOuts in system mode', () => {
  const Module = require('node:module');
  const origLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === 'electron') {
      return {
        BrowserWindow: class {
          isDestroyed() { return true; }
          destroy() {}
          loadFile() { return Promise.resolve(); }
          on() {}
        },
        ipcMain: { on() {}, removeListener() {} },
      };
    }
    return origLoad.apply(this, arguments);
  };
  let OwnSound;
  try {
    delete require.cache[require.resolve('../own-sound.js')];
    ({ OwnSound } = require('../own-sound.js'));
  } finally {
    Module._load = origLoad;
  }
  const settings = { audio: { ownMode: 'custom', ownOuts: [{ id: 'speaker-1', vol: 1, delay: 0 }] } };
  let saved = 0;
  const o = new OwnSound({ settings: () => settings, save: () => { saved++; }, push: () => {}, dir: ROOT, capture: { acquire: async () => false, release: () => {} } });
  // Before setDefault(), defId is '' so outs() must return [] (prevents doubled PC audio on launch).
  assert.deepEqual(o.outs(), []);
  o.setDefault('speaker-1');
  // speaker-1 IS the default speaker, so it must still be filtered out (no echo).
  assert.deepEqual(o.outs(), []);
  o.setDefault('speaker-2');
  assert.deepEqual(o.outs(), [{ id: 'speaker-1', vol: 1, delay: 0 }]);
  // Switching back to system mode clears stale ownOuts.
  o.mode('system');
  assert.equal(settings.audio.ownMode, 'system');
  assert.deepEqual(settings.audio.ownOuts, []);
  assert.ok(saved > 0);
});

test('own-sound-renderer filters default deviceId and groupId and listens to devicechange', () => {
  const src = fs.readFileSync(path.join(ROOT, 'shared', 'own-sound-renderer.js'), 'utf8');
  assert.match(src, /defaultKeys/);
  assert.match(src, /groupId/);
  assert.match(src, /devicechange/);
});

test('BleHost pauses BLE advertising after 3 rapid aborts to avoid disrupting Bluetooth audio', () => {
  const src = fs.readFileSync(path.join(ROOT, 'shared', 'blepipe.js'), 'utf8');
  assert.match(src, /this\.aborts\s*>=?\s*3/);
  assert.match(src, /bleStop/);
});

test('Vdd.check disables Virtual Display Driver in Error/Degraded state when Extend is off', () => {
  const src = fs.readFileSync(path.join(ROOT, 'windows', 'vdd.js'), 'utf8');
  assert.match(src, /status\s*!==\s*'Disabled'/);
  assert.match(src, /this\.setOn\(false\)/);
});

test('PhoneBridge _dropStale clears offline IP and zombie mDNS TLS entries and supports Wi-Fi New DeX toggle', async () => {
  const meshSrc = fs.readFileSync(path.join(ROOT, 'windows', 'mesh', 'phone-bridge.js'), 'utf8');
  const stdSrc = fs.readFileSync(path.join(ROOT, 'windows', 'phone-bridge.js'), 'utf8');
  for (const [label, src] of [['mesh', meshSrc], ['std', stdSrc]]) {
    assert.match(src, /_adb-tls-connect\._tcp/, `${label}: must clean zombie TLS offline entries`);
    assert.match(src, /async toggleNewDex\(enable\)/, `${label}: must expose toggleNewDex`);
    assert.match(src, /com\.sec\.android\.app\.launcher/, `${label}: must switch to One UI Home for New DeX`);
    assert.match(src, /dexPrevHome/, `${label}: must save and restore custom launcher`);
    assert.match(src, /settings put system new_dex 1/, `${label}: must enable new_dex`);
    assert.match(src, /settings put system new_dex 0/, `${label}: must disable new_dex`);
  }

  // Verify IPC & UI wiring for 1-click Wi-Fi New DeX
  const ipcMesh = fs.readFileSync(path.join(ROOT, 'windows', 'mesh', 'ipc.js'), 'utf8');
  const preloadMesh = fs.readFileSync(path.join(ROOT, 'windows', 'mesh', 'preload-app.js'), 'utf8');
  const uiHome = fs.readFileSync(path.join(ROOT, 'shared', 'ui-home.js'), 'utf8');
  const uiMirror = fs.readFileSync(path.join(ROOT, 'shared', 'ui-mirror.js'), 'utf8');
  assert.match(ipcMesh, /phone\('phoneDex'/);
  assert.match(preloadMesh, /phoneDex:\s*call\('phoneDex'\)/);
  assert.match(uiHome, /api\.phoneDex/);
  assert.match(uiMirror, /api\.phoneDex/);
});
