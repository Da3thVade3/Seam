'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('Seam Full KVM Unlock service and credential provider use dedicated Seam pipe and CLSID', () => {
  const cs = read('windows/fullkvm/service/Unlock.cs');
  const cpp = read('windows/fullkvm/unlock/TwinDeskUnlock.cpp');
  assert.match(cs, /const string PipeName = "Seam\.unlock";/);
  assert.match(cs, /public const string Clsid = "\{9C4A2E71-8B3D-4F12-A605-7E1D3B9F4C28\}";/);
  assert.match(cpp, /\\\\\.\\\\pipe\\\\Seam\.unlock/);
  assert.match(cpp, /0x9c4a2e71,\s*0x8b3d,\s*0x4f12,\s*\{\s*0xa6,\s*0x05,\s*0x7e,\s*0x1d,\s*0x3b,\s*0x9f,\s*0x4c,\s*0x28\s*\}/);
  assert.doesNotMatch(cs, /"TwinDesk\.unlock"/);
  assert.doesNotMatch(cpp, /\\\\pipe\\\\TwinDesk\.unlock"/);
});

test('syscapture retries after transient helper errors and only caches permanent OS errors', async () => {
  delete require.cache[require.resolve('../../windows/syscapture.js')];
  const syscap = require('../../windows/syscapture.js');
  let calls = 0;
  syscap.useHelper({
    proc: { pid: 1 },
    request: async () => {
      calls++;
      if (calls === 1) throw new Error('helper not running');
      throw new Error('process loopback needs Windows 10 build 20348 or later');
    },
  });
  const fakeWc = { isDestroyed: () => false, send: () => {} };
  assert.equal(await syscap.acquire('t1', fakeWc), false);
  // Second call MUST retry because 'helper not running' is transient.
  assert.equal(await syscap.acquire('t1', fakeWc), false);
  assert.equal(calls, 2);
  // Third call MUST NOT retry because build 20348 is permanent OS incompatibility.
  assert.equal(await syscap.acquire('t1', fakeWc), false);
  assert.equal(calls, 2);
});

test('pcm-worklet uses 10ms lowLatency buffering for local capture and 40ms default for Wi-Fi phone audio', () => {
  let Registered = null;
  class AudioWorkletProcessor { constructor() { this.port = { onmessage: null }; } }
  vm.runInNewContext(read('windows/pcm-worklet.js'), {
    AudioWorkletProcessor,
    Float32Array,
    Math,
    registerProcessor: (_name, cls) => { Registered = cls; },
  });
  assert.ok(Registered);
  const local = new Registered({ processorOptions: { lowLatency: true } });
  const remote = new Registered({});
  assert.equal(local.primeFrames, 480);
  assert.equal(local.targetFrames, 720);
  assert.equal(local.maxFrames, 1920);
  assert.equal(remote.primeFrames, 1920);
  assert.equal(remote.targetFrames, 2880);
  assert.equal(remote.maxFrames, 7680);
});

test('window bounds guard and clean relaunch/quit lock release exist in both main entrypoints', () => {
  for (const rel of ['windows/main.js', 'windows/mesh/main.js']) {
    const src = read(rel);
    assert.match(src, /function isBoundsVisible\(/, `${rel} missing isBoundsVisible`);
    assert.match(src, /releaseSingleInstanceLock\(\)/, `${rel} missing releaseSingleInstanceLock`);
    assert.match(src, /setTimeout\(\(\) => app\.exit\(0\)/, `${rel} missing exit fallback`);
  }
  const multi = read('windows/multi.js');
  assert.match(multi, /releaseSingleInstanceLock\(\)/);
  assert.match(multi, /app\.exit\(0\)/);
});

test('multi-phone camera routing and draggable screen positions map are wired', () => {
  assert.match(read('windows/mesh/preload-app.js'), /phonePick:\s*call\('phonePick'\)/);
  assert.match(read('windows/mesh/ipc.js'), /phone\('phonePick'/);
  assert.match(read('windows/mesh/ipc.js'), /o\.phoneId/);
  assert.match(read('windows/mesh/phones.js'), /windows:\s*u\.views \? u\.views\.list\(\) : \[\]/);
  assert.match(read('shared/ui-camera.js'), /pickedPhone\(s\)/);
  assert.match(read('shared/ui-camera.js'), /phoneId:/);
  assert.match(read('windows/scrcpy.js'), /pkill -f 'scid=/);
  assert.match(read('windows/phoneview.js'), /stayAwake:\s*true,\s*keepActive:\s*true/);
  assert.match(read('windows/mesh/ui-cursor.js'), /MonitorMap\.create/);
  assert.match(read('shared/ui-monitor-map.js'), /mm-mon-sub/);
});

test('I18n brandSeam rebrands UI strings to Seam while preserving credits, URLs, and user vars', () => {
  const I18n = require('../../shared/i18n.js');
  const en = I18n.create('en');
  assert.equal(en.t('TwinDesk iPhone'), 'Seam iPhone');
  assert.equal(en.t('TwinDesk’s tile is chosen first and asks the phone at once'), 'Seam’s tile is chosen first and asks the phone at once');
  assert.equal(en.t('Read by TwinDesk on the phone once wireless debugging is set up'), 'Read by Seam on the phone once wireless debugging is set up');
  assert.equal(en.t('Only in TwinDesk Professional (free)'), 'Only in Seam Pro (free)');
  assert.equal(en.t('TwinDesk Drive'), 'Seam Drive');
  assert.equal(en.t('Visit https://github.com/InukaAsith/TwinDesk for source'), 'Visit https://github.com/InukaAsith/TwinDesk for source');
  assert.equal(en.t('All your computers and phones as one desk · Fork of TwinDesk'), 'All your computers and phones as one desk · Fork of TwinDesk');
  assert.equal(en.t('Pulls upstream TwinDesk updates'), 'Pulls upstream TwinDesk updates');
  assert.equal(en.t('Connected to {name}', { name: 'TwinDesk-PC' }), 'Connected to TwinDesk-PC');
});
