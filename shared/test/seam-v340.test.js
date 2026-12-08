// Seam v3.4.0 — Phase 1 UI streamlining & redundant feature shedding tests.
// Run: node --test shared/test/seam-v340.test.js
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');

test('SeamNav sheds redundant tabs while keeping user-selected tools', () => {
  const src = fs.readFileSync(path.join(ROOT, 'shared', 'ui-seam-nav.js'), 'utf8');
  const expectedShed = [
    'airplay', 'web', 'mac-pc', 'receive', 'apps', 'deck',
    'drop', 'activity', 'iossign', 'meshmgr', 'biounlock',
    'debug', 'overview',
  ];
  for (const id of expectedShed) {
    assert.ok(src.includes(`'${id}'`), `SHED should include '${id}'`);
  }
  assert.ok(src.includes('isShed'), 'SeamNav should expose isShed helper');
  // Must NOT shed user-kept features:
  const shedBlock = src.slice(src.indexOf('const SHED = new Set(['), src.indexOf(']);', src.indexOf('const SHED = new Set([')));
  for (const keep of ['terminal', 'mount', 'pfiles', 'camera', 'papps', 'rezume', 'calls', 'messages', 'media']) {
    assert.ok(!shedBlock.includes(`'${keep}'`), `SHED must NOT include kept tab '${keep}'`);
  }
});

test('windows/ui-files.js is streamlined to one clean page without File Shelf, Drive, or SMB', () => {
  const src = fs.readFileSync(path.join(ROOT, 'windows', 'ui-files.js'), 'utf8');
  assert.ok(!src.includes("UI.tabbed('files'"), 'File Sharing should not use redundant 5-tab bar');
  assert.ok(!src.includes('File Shelf'), 'File Shelf should be shed');
  assert.ok(!src.includes('TwinDesk Drive'), 'TwinDesk Drive should be shed');
  assert.ok(!src.includes('Shared folders'), 'Shared folders should be shed');
  assert.ok(!src.includes('Network folders'), 'SMB Network folders should be shed');
  assert.ok(src.includes('Drop files or folders here'), 'Send drop zone preserved');
  assert.ok(src.includes('Copy and paste files'), 'Copy/paste shortcuts preserved');
  assert.ok(src.includes('Drag files across screen edge'), 'Edge drag toggle preserved');
  assert.ok(src.includes('For phone → laptop, use Phone Files or Share → Seam'), 'Accurate edge-drag direction hint present');
});

test('shared/ui-fullkvm.js merges Login & UAC + Phone unlock into Security & Unlock', () => {
  const src = fs.readFileSync(path.join(ROOT, 'shared', 'ui-fullkvm.js'), 'utf8');
  assert.ok(src.includes("title: 'Security & Unlock'"), 'Unified tab should be titled Security & Unlock');
  assert.ok(src.includes("UI.card(t('Phone unlock')"), 'Phone unlock card merged into Security & Unlock');
  assert.ok(src.includes('navHidden: true'), 'Legacy biounlock tab should be navHidden');
  assert.ok(src.includes("UI.onShown(page, (shown) => { if (shown) UI.go('fullkvm'); })"), 'Legacy biounlock deep-link redirects to fullkvm');
});

test('shared/search-index.js adds Seam v3.3.7-v3.4.0 features and drops shed tabs', () => {
  const S = require(path.join(ROOT, 'shared', 'search-index.js'));
  const win = S.forApp('windows');
  assert.ok(S.match('antigravity live', win).some((e) => e.id === 'home'), 'Antigravity Live indexed on home');
  assert.ok(S.match('uhid mouse', win).some((e) => e.id === 'mirror'), 'UHID mouse indexed on mirror');
  assert.ok(S.match('samsung dex', win).some((e) => e.id === 'mirror'), 'Auto New DeX indexed on mirror');
  assert.ok(S.match('security unlock', win).some((e) => e.id === 'fullkvm'), 'Security & Unlock indexed on fullkvm');
  for (const shed of ['airplay', 'web', 'deck', 'drop', 'activity', 'meshmgr', 'mac-pc', 'apps']) {
    assert.ok(!win.some((e) => e.id === shed), `Shed page '${shed}' should not appear in Windows search`);
  }
});

test('Android MainActivity.kt sheds redundant tabs while keeping user-selected tabs', () => {
  const kt = fs.readFileSync(path.join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'twindesk', 'android', 'MainActivity.kt'), 'utf8');
  assert.ok(kt.includes('private val SHED_TABS = setOf(Tab.Deck, Tab.Drop, Tab.Activity, Tab.Media, Tab.Overview)'), 'Android SHED_TABS defined');
  const secStart = kt.indexOf('private enum class SeamSection');
  const secEnd = kt.indexOf('}', secStart);
  const secBlock = kt.slice(secStart, secEnd);
  for (const shed of ['Tab.Deck', 'Tab.Drop', 'Tab.Activity', 'Tab.Media', 'Tab.Overview']) {
    assert.ok(!secBlock.includes(shed), `SeamSection should not include ${shed}`);
  }
  for (const keep of ['Tab.Rezume', 'Tab.Camera', 'Tab.Calls', 'Tab.Messages', 'Tab.Photos', 'Tab.FileAccess']) {
    assert.ok(secBlock.includes(keep), `SeamSection should keep ${keep}`);
  }
});

test('Version bumped to 3.4.0 across Windows, Android, and Android TV', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'windows', 'package.json'), 'utf8'));
  assert.equal(pkg.version, '3.4.0');
  assert.equal(pkg.displayVersion, '3.4.0');
  const ag = fs.readFileSync(path.join(ROOT, 'android', 'app', 'build.gradle.kts'), 'utf8');
  assert.ok(ag.includes('versionCode = 30400'));
  assert.ok(ag.includes('versionName = "3.4.0"'));
  const tv = fs.readFileSync(path.join(ROOT, 'android-tv', 'app', 'build.gradle.kts'), 'utf8');
  assert.ok(tv.includes('versionCode = 30400'));
  assert.ok(tv.includes('versionName = "3.4.0"'));
});
