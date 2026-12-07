// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This PC's sound without TwinDesk's own, for every sound window that sends it (sound.js, one per
// device in Multi-device): the helper's process loopback (windows-helper/src/SoundCapture.cs) leaves
// TwinDesk's process tree out, so the sound another computer plays here never goes back to it (two
// computers sharing sound both ways looped). One capture, fanned out like the Mac's audiohub.js:
// 48 kHz stereo float32 frames, 'pcm' to each window.
//
// Windows older than 10 build 20348 can't: acquire() resolves false and sound.js keeps Chromium's
// capture (getDisplayMedia loopback), which still has the loop there.
'use strict';

const net = require('net');

let helper = null;
let sock = null;
let starting = null;
let stopping = null;
let retryCount = 0;
let retryTimer = null;
let unsupported = ''; // why the helper can't (asked once per run)
let rest = null;
let mutedByUs = false;
let wantMute = false;
const consumers = new Map(); // name -> webContents

function useHelper(h) {
  helper = h;
}

// Start feeding `wc` ('pcm' messages); true when the helper's capture runs, false: use Chromium's.
async function acquire(name, wc) {
  consumers.set(name, wc);
  if (sock) return true;
  if (unsupported || !helper) return false;
  if (!starting) starting = start().finally(() => { starting = null; });
  const ok = await starting;
  if (!ok) consumers.delete(name);
  return ok;
}

function waitHelperReady(ms = 2500) {
  if (!helper) return Promise.resolve(false);
  if (helper.proc) return Promise.resolve(true);
  if (helper.stopped || helper.error) return Promise.resolve(false);
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      clearTimeout(t);
      if (helper && helper.removeListener) helper.removeListener('ready', onReady);
      resolve(v);
    };
    const onReady = () => finish(!!(helper && helper.proc));
    const t = setTimeout(() => finish(!!(helper && helper.proc)), ms);
    if (helper.on) helper.on('ready', onReady);
  });
}

async function start() {
  try {
    clearTimeout(retryTimer);
    retryTimer = null;
    if (stopping) await stopping.catch(() => {});
    if (!consumers.size) return false;
    if (!helper.proc) await waitHelperReady(2500);
    const r = await helper.request('soundCapture', { on: true, pid: process.pid }, 8000);
    if (!r || !r.ok || typeof r.pipe !== 'string') throw new Error((r && r.error) || 'no capture');
    if (!consumers.size) { stopHelper(); return false; } // released while it started
    const s = await new Promise((resolve, reject) => {
      const conn = net.connect(r.pipe, () => resolve(conn));
      conn.once('error', reject);
    });
    if (!consumers.size) { s.destroy(); stopHelper(); return false; }
    sock = s;
    retryCount = 0;
    rest = null;
    s.on('data', (buf) => { if (sock === s) forward(buf); });
    s.on('error', () => {});
    s.on('close', () => {
      if (sock !== s) return; // stale socket from a previous toggle
      sock = null;
      applyMute();
      if (consumers.size) {
        console.log('[sound] capture ended');
        if (retryCount < 3) {
          retryCount++;
          clearTimeout(retryTimer);
          retryTimer = setTimeout(() => {
            if (consumers.size && !sock && !starting) {
              starting = start().finally(() => { starting = null; });
            }
          }, 250 * retryCount);
        }
      }
    });
    applyMute();
    return true;
  } catch (e) {
    const msg = e.message || String(e);
    // Only cache permanent OS incompatibility; transient helper restarts must retry next time so
    // we never get permanently stuck on Chromium's loopback fallback (which glitches laptop speakers).
    if (/20348|not supported|E_NOTIMPL|0x80004001/i.test(msg)) {
      unsupported = msg;
      console.log('[sound] process loopback unsupported on this Windows build, using Chromium capture:', msg);
    } else {
      console.log('[sound] process loopback temporarily unavailable, retrying next session:', msg);
    }
    return false;
  }
}

function forward(buf) {
  if (!consumers.size) return;
  if (rest) buf = Buffer.concat([rest, buf]);
  const whole = buf.length - (buf.length % 8); // whole stereo float32 frames
  rest = whole < buf.length ? Buffer.from(buf.subarray(whole)) : null;
  if (!whole) return;
  const frames = buf.subarray(0, whole);
  for (const [name, wc] of consumers) {
    if (wc.isDestroyed()) consumers.delete(name);
    else wc.send('pcm', frames);
  }
}

function release(name) {
  if (!consumers.delete(name) || consumers.size) return;
  clearTimeout(retryTimer);
  retryTimer = null;
  retryCount = 0;
  if (sock) { const old = sock; sock = null; old.destroy(); }
  stopHelper();
  applyMute();
}

function stopHelper() {
  if (helper) {
    stopping = helper.request('soundCapture', { on: false }, 3000)
      .catch(() => {})
      .finally(() => { stopping = null; });
  }
}

// "Mute this PC while sending": the speakers muted while the capture runs (it taps the apps' streams
// before the endpoint's mute, so the sound still goes out); given back when it stops.
function setMute(on) {
  wantMute = !!on;
  applyMute();
}

function applyMute() {
  const on = !!(sock && wantMute);
  if (on === mutedByUs || !helper) return;
  mutedByUs = on;
  helper.request('deckVolume', { input: false, mute: on }, 5000).catch(() => {});
}

function active() {
  return !!sock;
}

// App quitting: the speakers back.
function shutdown() {
  if (mutedByUs && helper) helper.send && helper.send('deckVolume', { input: false, mute: false });
  mutedByUs = false;
  consumers.clear();
  if (sock) sock.destroy();
  sock = null;
}

module.exports = { useHelper, acquire, release, setMute, active, shutdown };
