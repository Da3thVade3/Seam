// Seam v3.4.1 — Phase 2 Unified Solid Explorer-style Phone Files & native drag-out tests.
// Run: node --test shared/test/seam-v341.test.js
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const P = require(path.join(ROOT, 'shared', 'protocol.js'));
const { PhoneHub } = require(path.join(ROOT, 'shared', 'phonehub.js'));

test('Protocol defines FS_CAT, FS_THUMB, FS_STAGE in JS and Android Proto.kt', () => {
  assert.equal(P.T.FS_CAT, 'fs.cat');
  assert.equal(P.T.FS_THUMB, 'fs.thumb');
  assert.equal(P.T.FS_STAGE, 'fs.stage');
  const protoKt = fs.readFileSync(path.join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'twindesk', 'android', 'Proto.kt'), 'utf8');
  assert.ok(protoKt.includes('const val FS_CAT = "fs.cat"'));
  assert.ok(protoKt.includes('const val FS_THUMB = "fs.thumb"'));
  assert.ok(protoKt.includes('const val FS_STAGE = "fs.stage"'));
});

test('PhoneHub forwards fs.cat/fs.thumb, stages files to disk, caches repeat requests, and supports drag-out', () => {
  const sent = [];
  const server = new EventEmitter();
  server.current = { os: 'android', deviceId: 's24-test', name: 'Galaxy S24' };
  server.sendToClient = (m) => sent.push(m);

  const settings = { hub: { calls: false, messages: false, media: false, files: true } };
  const hub = new PhoneHub({ server, getSettings: () => settings, save: () => {} });

  const received = [];
  hub.on('data', (m) => received.push(m));

  // 1. Category query forwarded cleanly
  hub.ask({ t: P.T.FS_CAT, cat: 'documents', q: 'invoice', n: 200 });
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0], { t: 'fs.cat', cat: 'documents', q: 'invoice', n: 200 });

  // 2. Thumbnail batch forwarded cleanly (rejecting traversal paths)
  hub.ask({ t: P.T.FS_THUMB, paths: ['DCIM/Camera/a.jpg', '../etc/passwd', 'Download/b.mp4'] });
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[1], { t: 'fs.thumb', paths: ['DCIM/Camera/a.jpg', 'Download/b.mp4'] });

  // 3. Stage file request forwarded, then answer written to disk without leaking base64 to renderer
  hub.ask({ t: P.T.FS_STAGE, path: 'Download/report.pdf' });
  assert.equal(sent.length, 3);
  assert.deepEqual(sent[2], { t: 'fs.stage', path: 'Download/report.pdf' });

  const sample = Buffer.from('%PDF-1.7 Seam test document');
  hub.onAnswer({ t: P.T.FS_STAGE, path: 'Download/report.pdf', name: 'report.pdf', size: sample.length, ok: true, b64: sample.toString('base64') });
  assert.equal(received.length, 1);
  assert.equal(received[0].ok, true);
  assert.equal(received[0].path, 'Download/report.pdf');
  assert.equal('b64' in received[0], false, 'raw base64 must stay in main process, not renderer');

  const entry = hub.staged.get(hub.stageKey('Download/report.pdf'));
  assert.ok(entry && fs.existsSync(entry.file), 'staged file exists on local disk');
  assert.deepEqual(fs.readFileSync(entry.file), sample);

  // 4. Repeat stage request hits local cache immediately without asking phone again
  hub.ask({ t: P.T.FS_STAGE, path: 'Download/report.pdf' });
  assert.equal(sent.length, 3, 'cached stage must not re-request from phone');
  assert.equal(received.length, 2);
  assert.equal(received[1].cached, true);

  // 5. Native dragFile invokes startDrag with the staged local file
  let dragCall = null;
  entry.icon = { isEmpty: () => false, kind: 'shell-icon' };
  const ok = hub.dragFile({ startDrag: (opts) => { dragCall = opts; } }, 'Download/report.pdf', 'report.pdf', '');
  assert.equal(ok, true);
  assert.equal(dragCall.file, entry.file);
  assert.equal(dragCall.icon.kind, 'shell-icon');

  // Cleanup temp test file
  try { fs.unlinkSync(entry.file); } catch (_) {}
});

test('Unified Phone Files UI has all 6 Solid Explorer categories, dragFile, and sheds standalone Photos', () => {
  const pfiles = fs.readFileSync(path.join(ROOT, 'shared', 'ui-pfiles.js'), 'utf8');
  for (const cat of ['photos', 'videos', 'documents', 'downloads', 'audio', 'folders']) {
    assert.ok(pfiles.includes(`id: '${cat}'`), `ui-pfiles.js should include category '${cat}'`);
  }
  assert.ok(pfiles.includes('api.dragFile'), 'ui-pfiles.js should wire native dragFile');
  assert.ok(pfiles.includes("t: 'fs.cat'"), 'ui-pfiles.js should query fs.cat');
  assert.ok(pfiles.includes("t: 'fs.thumb'"), 'ui-pfiles.js should request fs.thumb');
  assert.ok(pfiles.includes("t: 'fs.stage'"), 'ui-pfiles.js should stage files via fs.stage');

  const nav = fs.readFileSync(path.join(ROOT, 'shared', 'ui-seam-nav.js'), 'utf8');
  const shedBlock = nav.slice(nav.indexOf('const SHED = new Set(['), nav.indexOf(']);', nav.indexOf('const SHED = new Set([')));
  assert.ok(shedBlock.includes("'media'"), 'standalone media (Photos) tab should now be shed in SeamNav');

  const fsKt = fs.readFileSync(path.join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'twindesk', 'android', 'FsBrowse.kt'), 'utf8');
  assert.ok(fsKt.includes('fun cat(m: JSONObject)'));
  assert.ok(fsKt.includes('fun thumbs(paths: JSONArray?)'));
  assert.ok(fsKt.includes('fun stage(m: JSONObject)'));
});

test('PhoneHub copyFile puts staged or mounted files on Windows clipboard with zero Downloads clutter', async () => {
  const os = require('os');
  const tmpMount = fs.mkdtempSync(path.join(os.tmpdir(), 'seam-mount-'));
  const dlDir = path.join(tmpMount, 'Download');
  fs.mkdirSync(dlDir, { recursive: true });
  const directFile = path.join(dlDir, 'slides.pdf');
  fs.writeFileSync(directFile, 'mounted-zero-copy');

  const clipped = [];
  const server = new EventEmitter();
  server.current = { os: 'android', deviceId: 's24-mount', name: 'Galaxy S24' };
  server.sendToClient = () => { throw new Error('must not ask phone when mounted!'); };

  const settings = { hub: { calls: false, messages: false, media: false, files: true } };
  const hub = new PhoneHub({
    server,
    getSettings: () => settings,
    save: () => {},
    copyFiles: async (paths) => { clipped.push(...paths); },
    mountRoot: () => tmpMount,
  });

  const ok = await hub.copyFile(['Download/slides.pdf']);
  assert.equal(ok, true);
  assert.deepEqual(clipped, [directFile]);

  const pfiles = fs.readFileSync(path.join(ROOT, 'shared', 'ui-pfiles.js'), 'utf8');
  assert.ok(pfiles.includes("do: 'copyFile'"), 'ui-pfiles should wire Copy to Windows clipboard');
  assert.ok(pfiles.includes("k === 'c'"), 'ui-pfiles should wire Ctrl+C shortcut');
  assert.ok(!pfiles.includes('saving to {folder} at full speed'), 'dragstart must never auto-download to Downloads');

  fs.rmSync(tmpMount, { recursive: true, force: true });
});

test('Android battery optimizations pause screen-off beacons, BLE scans, and passive 1s pings', () => {
  const disc = fs.readFileSync(path.join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'twindesk', 'android', 'Discovery.kt'), 'utf8');
  assert.ok(disc.includes('BEACON_SCREEN_OFF_MS = 20000L'));
  assert.ok(disc.includes('BEACON_CONNECTED_OFF_MS = 60000L'));
  assert.ok(disc.includes('if (screenOn || !connected)'));

  const core = fs.readFileSync(path.join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'twindesk', 'android', 'Core.kt'), 'utf8');
  assert.ok(!core.includes('agent.active || agent.pending != null'), 'passive agent.active must not keep 1s pings running');
  assert.ok(core.includes('agent.pending != null'));
  assert.ok(core.includes('(screenOn || link.ble)'), 'BLE scanning pauses while screen is off');
  assert.ok(core.includes('screenOn && !link.connected'), 'BLE advertising pauses while screen is off');
});

test('Version bumped to 3.4.1.2 across Windows, Android, and Android TV', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'windows', 'package.json'), 'utf8'));
  assert.equal(pkg.version, '3.4.1');
  assert.equal(pkg.displayVersion, '3.4.1.2');
  const ag = fs.readFileSync(path.join(ROOT, 'android', 'app', 'build.gradle.kts'), 'utf8');
  assert.ok(ag.includes('versionCode = 30402'));
  assert.ok(ag.includes('versionName = "3.4.1.2"'));
  const tv = fs.readFileSync(path.join(ROOT, 'android-tv', 'app', 'build.gradle.kts'), 'utf8');
  assert.ok(tv.includes('versionCode = 30402'));
  assert.ok(tv.includes('versionName = "3.4.1.2"'));
});
