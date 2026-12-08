// Seam — automated verification of Option A 5-Tab Nav, Control Center icons, and tab coverage.
// Run: node shared/test/seam-nav.test.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..', '..');

// 1. Parse all valid icon keys from windows/ui-kit.js
const kitSrc = fs.readFileSync(path.join(ROOT, 'windows', 'ui-kit.js'), 'utf8');
const iconsMatch = kitSrc.match(/const ICONS = \{([\s\S]*?)\n\};/);
assert.ok(iconsMatch, 'ICONS block found in windows/ui-kit.js');
const validIcons = new Set([...iconsMatch[1].matchAll(/^\s*([a-z0-9_]+):/gm)].map((m) => m[1]));
assert.ok(validIcons.size >= 30, 'expected >= 30 icons in ui-kit.js');

// 2. Verify every UI.tab() across windows/ and shared/ has valid icon + SeamNav bucket mapping
const navSrc = fs.readFileSync(path.join(ROOT, 'shared', 'ui-seam-nav.js'), 'utf8');
const homeSrc = fs.readFileSync(path.join(ROOT, 'shared', 'ui-home.js'), 'utf8');

function fakeEl(tag) {
  const kids = [];
  const classes = new Set();
  const attrs = {};
  const node = {
    tag,
    children: kids,
    hidden: false,
    textContent: '',
    style: {},
    dataset: {},
    className: '',
    classList: {
      toggle(c, on) { if (on === undefined) { if (classes.has(c)) classes.delete(c); else classes.add(c); } else if (on) classes.add(c); else classes.delete(c); },
      add(c) { classes.add(c); },
      remove(c) { classes.delete(c); },
      contains(c) { return classes.has(c); },
    },
    setAttribute(k, v) { attrs[k] = String(v); },
    getAttribute(k) { return attrs[k]; },
    append(...items) { for (const x of items) if (x) kids.push(x); },
    replaceChildren(...items) { kids.length = 0; for (const x of items) if (x) kids.push(x); },
    click() { if (typeof node.onclick === 'function') node.onclick(); },
    focus() {},
  };
  return node;
}

const usedIcons = [];
const registeredTabs = [];
const apiCalls = [];
const navEvents = [];

const ctx = {
  window: {
    I18n: { t: (s) => s },
    dispatchEvent(e) { navEvents.push(e); },
  },
  CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } },
  I18n: { t: (s) => s },
  FeatureArt: { FREE: ['home', 'connection', 'general', 'about'] },
  UI: {
    state: null,
    webDev: null,
    WEB_KEEP: ['connection', 'web', 'airplay', 'general', 'about'],
    baseOf: (d) => d.variantOf || d.id,
    api: {
      setPcScreenMode: (m) => apiCalls.push(['setPcScreenMode', m]),
      setAudio: (p) => apiCalls.push(['setAudio', p]),
      setKvm: (p) => apiCalls.push(['setKvm', p]),
      setClipboard: (p) => apiCalls.push(['setClipboard', p]),
      setActivePeer: (id) => apiCalls.push(['setActivePeer', id]),
      connectPhone: (id) => apiCalls.push(['connectPhone', id]),
    },
    el(tag, props = {}, children = []) {
      const n = fakeEl(tag);
      if (props.class) n.className = props.class;
      if (props.text) n.textContent = props.text;
      if (props.attrs) for (const [k, v] of Object.entries(props.attrs)) n.setAttribute(k, v);
      for (const c of [].concat(children)) if (c) n.append(c);
      return n;
    },
    icon(name) {
      usedIcons.push(name);
      assert.ok(validIcons.has(name), `Unknown UI.icon('${name}') — missing from windows/ui-kit.js ICONS!`);
      return fakeEl('svg');
    },
    button(label, onclick) {
      const b = fakeEl('button');
      b.textContent = label;
      b.onclick = onclick;
      return b;
    },
    tab(def) { registeredTabs.push(def); },
  },
};
vm.createContext(ctx);
vm.runInContext(navSrc, ctx);
vm.runInContext(homeSrc, ctx);

// 3. Build Home Control Center and verify EVERY icon + click handler (disconnected & connected)
assert.strictEqual(registeredTabs.length, 1);
const homeDef = registeredTabs[0];
assert.strictEqual(homeDef.id, 'home');
const homeBody = fakeEl('div');
const renderHome = homeDef.build(homeBody);

// Walk buttons inside homeBody
function collectButtons(n, out = []) {
  if (!n) return out;
  if (n.tag === 'button') out.push(n);
  for (const c of n.children || []) collectButtons(c, out);
  return out;
}

// Disconnected state: clicking Quick Actions should navigate cleanly instead of silently failing
const sDisconnected = { link: { state: 'idle' }, peers: [], pcScreen: { mode: 'off' }, audio: {}, kvm: {}, clipboard: { enabled: false } };
ctx.UI.state = sDisconnected;
renderHome(sDisconnected);
const btns = collectButtons(homeBody);
assert.ok(btns.length >= 10, 'Home should render Pair + 6 Quick Actions + 6 Jump items');
const qaExtend = btns.find((b) => b.getAttribute('data-qa') === 'extend');
const qaMirror = btns.find((b) => b.getAttribute('data-qa') === 'mirror');
const qaSound = btns.find((b) => b.getAttribute('data-qa') === 'sound');
const qaKvm = btns.find((b) => b.getAttribute('data-qa') === 'kvm');
const qaClip = btns.find((b) => b.getAttribute('data-qa') === 'clip');
assert.ok(qaExtend && qaMirror && qaSound && qaKvm && qaClip);

qaExtend.click();
assert.strictEqual(navEvents.pop().detail, 'pc-mac', 'Extend while unpaired opens Share screen');
qaSound.click();
assert.strictEqual(navEvents.pop().detail, 'audio', 'Sound while unpaired opens Audio');

// Connected state: clicking Quick Actions should toggle live APIs
const sConnected = {
  link: { state: 'connected', rtt: 4 },
  peers: [{ id: 'tab1', name: 'Galaxy Tab S6 Lite', os: 'android', state: 'connected', selected: true, rtt: 4, battery: 82 }],
  pcScreen: { mode: 'extend', targets: [{ id: 'tab1', mode: 'extend' }] },
  audio: { send: false, sending: false },
  kvm: { mouse: true, linked: true },
  kvmState: { paused: false },
  clipboard: { enabled: true },
};
ctx.UI.state = sConnected;
renderHome(sConnected);
qaExtend.click();
assert.deepEqual(apiCalls.pop(), ['setPcScreenMode', 'off'], 'Extend toggles off when live');
qaMirror.click();
assert.deepEqual(apiCalls.pop(), ['setPcScreenMode', 'mirror'], 'Mirror turns on when live');
qaSound.click();
assert.deepEqual(apiCalls.pop(), ['setAudio', { send: true }], 'Sound toggles on');
qaKvm.click();
assert.deepEqual(apiCalls.pop(), ['setKvm', { shared: false }], 'KVM toggles off when active');
qaClip.click();
assert.deepEqual(apiCalls.pop(), ['setClipboard', { enabled: false }], 'Clipboard toggles off');

// 4. Test SeamNav 5 buckets + sub-tab pill rendering + badge aggregation
const navEl = fakeEl('ul');
const subEl = fakeEl('div');
const views = new Map();
for (const [id, title, badge] of [
  ['home', 'Home', () => ''],
  ['pc-mac', 'Share screen', () => 'on'],
  ['audio', 'Audio', () => ''],
  ['cursor', 'Mouse', () => ''],
  ['media', 'Photos', () => ''],
  ['files', 'File Sharing', () => ''],
  ['calls', 'Calls', () => ''],
  ['notifications', 'Notifications', () => ''],
  ['connection', 'Connection', () => ''],
  ['fullkvm', 'Login & UAC', () => ''],
  ['general', 'General', () => ''],
  ['about', 'About', () => '1'],
]) {
  views.set(id, { def: { id, title, badge } });
}
let shownId = 'home';
const seamNav = ctx.window.SeamNav.create({
  nav: navEl,
  subnav: subEl,
  views,
  orderOf: (d) => [...views.keys()].indexOf(d.id),
  show: (id) => { shownId = id; },
});
assert.strictEqual(navEl.children.length, 5, 'Sidebar must have exactly 5 top-level buckets');

// Home hides subnav
seamNav.sync(views.get('home'), sConnected, true);
assert.strictEqual(subEl.hidden, true, 'Home has 1 tab so subnav stays hidden');

// Clicking Screen & Input opens pc-mac and shows 3 sub-tab pills
navEl.children[1].children[0].click();
assert.strictEqual(shownId, 'pc-mac');
seamNav.sync(views.get('pc-mac'), sConnected, true);
assert.strictEqual(subEl.hidden, false, 'Screen & Input shows sub-tab pills');
assert.strictEqual(subEl.children.length, 3, 'Screen & Input has 3 visible sub-tab pills');

// Settings aggregates '1' update badge from About
const settingsState = navEl.children[4].children[0].children[2];
assert.strictEqual(settingsState.textContent, '1', 'Settings bucket surfaces About update badge');

// 5. Verify Android MainActivity.kt SeamSection + SHED_TABS cover 100% of Tab.entries
const kt = fs.readFileSync(path.join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'twindesk', 'android', 'MainActivity.kt'), 'utf8');
const tabEnum = kt.match(/private enum class Tab\([^\)]*\)\s*\{([\s\S]*?)\n\}/)[1];
const tabNames = [...tabEnum.matchAll(/^\s*([A-Z][A-Za-z0-9]+)\(/gm)].map((m) => m[1]);
const secEnum = kt.match(/private enum class SeamSection\([^\)]*\)\s*\{([\s\S]*?)\n\}/)[1];
const secTabs = new Set([...secEnum.matchAll(/Tab\.([A-Z][A-Za-z0-9]+)/g)].map((m) => m[1]));
const shedLine = kt.match(/private val SHED_TABS = setOf\(([^\)]+)\)/);
const shedTabs = new Set(shedLine ? [...shedLine[1].matchAll(/Tab\.([A-Z][A-Za-z0-9]+)/g)].map((m) => m[1]) : []);
for (const name of tabNames) {
  assert.ok(secTabs.has(name) || shedTabs.has(name), `Android Tab.${name} is missing from SeamSection and SHED_TABS!`);
}

console.log(`seam-nav: all passed (${usedIcons.length} icon checks, ${secTabs.size} active + ${shedTabs.size} shed Android tabs covered, 5 desktop buckets verified)`);
