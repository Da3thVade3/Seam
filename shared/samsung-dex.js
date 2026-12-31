// Seam — Samsung DeX helper supporting both One UI 6/7 (settings system new_dex)
// and One UI 8/9 (Android Desktop Mode via DesktopModeTile Quick Settings tile).
'use strict';

const ONE_UI_HOME = 'com.sec.android.app.launcher';
const DEX_TILE = 'com.sec.android.app.launcher/com.honeyspace.dexservice.DesktopModeTile';

async function queryDex(adb, serial) {
  const cur = await adb.shell(serial, 'settings get system new_dex', { timeout: 4000 });
  const val = (!cur.code ? (cur.out || '').trim() : '');
  if (val === '0' || val === '1') {
    return { supported: true, mode: 'setting', active: val === '1' };
  }
  // One UI 8 / 9: New DeX moved to DesktopModeTile (state=2 active, state=1 inactive)
  const qs = await adb.shell(serial, 'dumpsys activity service com.android.systemui | grep -m1 "DesktopModeTile.*state="', { timeout: 5000 });
  const out = (!qs.code ? (qs.out || '') : '');
  const m = /state=(\d)/.exec(out);
  if (m) {
    return { supported: true, mode: 'tile', active: m[1] === '2' };
  }
  return { supported: false, mode: null, active: false };
}

async function setDex(adb, serial, wantOn, info) {
  const st = info || await queryDex(adb, serial);
  if (!st.supported) return { ok: false, error: 'Samsung DeX is not available on this device.' };
  if (st.mode === 'setting') {
    const r = await adb.shell(serial, `settings put system new_dex ${wantOn ? 1 : 0}`, { timeout: 4000 });
    if (r.code) return { ok: false, error: (r.err || r.out || 'Failed to toggle New DeX').trim() };
    return { ok: true, active: !!wantOn, mode: 'setting' };
  }
  if (st.active === !!wantOn) return { ok: true, active: !!wantOn, mode: 'tile' };
  const r = await adb.shell(serial, `cmd statusbar click-tile ${DEX_TILE}`, { timeout: 5000 });
  if (r.code) return { ok: false, error: (r.err || r.out || 'Failed to toggle One UI 9 DeX').trim() };
  return { ok: true, active: !!wantOn, mode: 'tile' };
}

module.exports = { ONE_UI_HOME, DEX_TILE, queryDex, setDex };
