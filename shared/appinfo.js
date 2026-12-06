// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Which TwinDesk the other device runs. Each side puts {v: its version, f: [feature ids]} in its
// dev.state (shared/devctl.js) as `app`; one that says nothing is older than this (2.5). Overview
// shows the other side's version (red when it's older), and the app tells once per session when the
// other side lacks something this one has.
'use strict';

// Features that need TwinDesk on both sides, by the id each side lists. Labels are shown as is
// (translated by the window or the notification).
const FEATURES = {
  lane: 'Faster mouse and keyboard',
  fastFiles: 'Faster file transfers',
  h265: 'H.265 screen sharing',
  chats: 'Chat apps in Messages',
};

// What this app has (the computers: all of them, H.265 unless switched off).
function mine() {
  return Object.keys(FEATURES).filter((k) => k !== 'h265' || !process.env.TWINDESK_NO_H265);
}

// 2.5.0-beta.1 < 2.5.0 < 2.5.0.1 < 2.5.1. Anything unparsable sorts first.
function parse(v) {
  const m = /^(\d+)\.(\d+)\.(\d+)(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?/.exec(String(v || ''));
  return m ? { n: [Number(m[1]), Number(m[2]), Number(m[3]), m[4] ? Number(m[4]) : 0], pre: m[5] || '' } : null;
}
function compare(a, b) {
  const x = parse(a), y = parse(b);
  if (!x || !y) return !x && !y ? 0 : !x ? -1 : 1;
  for (let i = 0; i < 4; i++) if (x.n[i] !== y.n[i]) return x.n[i] < y.n[i] ? -1 : 1;
  if (x.pre === y.pre) return 0;
  if (!x.pre || !y.pre) return x.pre ? -1 : 1; // a pre-release is before its release
  const p = x.pre.split('.'), q = y.pre.split('.');
  for (let i = 0; i < Math.max(p.length, q.length); i++) {
    if (p[i] === undefined) return -1;
    if (q[i] === undefined) return 1;
    const pn = /^\d+$/.test(p[i]), qn = /^\d+$/.test(q[i]);
    if (pn && qn && Number(p[i]) !== Number(q[i])) return Number(p[i]) < Number(q[i]) ? -1 : 1;
    if (pn !== qn) return pn ? -1 : 1;
    if (p[i] !== q[i]) return p[i] < q[i] ? -1 : 1;
  }
  return 0;
}

// Same major.minor series (e.g. 3.3.3 and 3.3.3.2 or 3.3.2): patch/fork revisions don't break features.
function sameMinor(a, b) {
  const x = parse(a), y = parse(b);
  return !!x && !!y && x.n[0] === y.n[0] && x.n[1] === y.n[1];
}

// The `app` field another side sent, kept to known sizes (null: it sent none).
function clean(a) {
  if (!a || typeof a !== 'object') return null;
  const v = typeof a.v === 'string' && parse(a.v) ? a.v.slice(0, 40) : '';
  const f = Array.isArray(a.f) ? a.f.filter((x) => typeof x === 'string').slice(0, 64).map((x) => x.slice(0, 40)) : null;
  return { v, f };
}

// The other side against this one. remote: clean()'s result or null. phone: a phone has its own
// features, so only the version counts.
//   version: theirs ('' unknown: an app from before this check), older/newer than ours,
//   missing: our feature ids they lack (none listed for an unknown one: we can't tell which),
//   warn: true only when an older major/minor release or missing features actually warrant nagging.
function check(ours, remote, { phone = false, features = mine() } = {}) {
  const v = remote ? remote.v : '';
  const c = v ? compare(v, ours) : -1;
  const missing = phone || !remote || !remote.f ? [] : features.filter((k) => !remote.f.includes(k));
  const older = c < 0;
  const warn = !v || missing.length > 0 || (older && !sameMinor(v, ours));
  return { version: v, older, newer: c > 0, missing, warn };
}

module.exports = { FEATURES, mine, parse, compare, sameMinor, clean, check };
