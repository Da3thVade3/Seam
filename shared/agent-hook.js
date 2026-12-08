#!/usr/bin/env node
// Seam (fork of TwinDesk) — Antigravity lifecycle hook client (zero dependencies).
// Invoked by ~/.gemini/config/hooks.json on SessionStart, PreInvocation, PreToolUse, PostToolUse, Stop.
// Sends progress & approval requests to Seam's localhost-only bridge; if Seam isn't running or has no
// approval decision to return, exits cleanly with empty stdout so Antigravity continues normally.
'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');

const appData = process.env.APPDATA || path.join(process.env.USERPROFILE || '', 'AppData', 'Roaming');
const metaPath = path.join(appData, 'Seam', 'agent-bridge.json');

function done(obj) {
  if (obj && typeof obj === 'object' && typeof obj.decision === 'string' && obj.decision) {
    process.stdout.write(JSON.stringify(obj));
  }
  process.exit(0);
}

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => { raw += c; });
process.stdin.on('end', () => {
  let meta;
  try {
    meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    if (!meta || !meta.port || !meta.token) return done(null);
  } catch (_) {
    return done(null);
  }

  let payload = {};
  try { payload = raw ? JSON.parse(raw) : {}; } catch (_) {}

  const ev = String(payload.hookEventName || '');
  const tcName = payload.toolCall && payload.toolCall.name;
  const isApprove = ev === 'PreToolUse' && tcName && tcName !== 'update_steps' && tcName !== 'update_focus' && tcName !== 'read_file' && tcName !== 'search_web';
  const endpoint = isApprove ? '/approve' : '/event';
  const timeoutMs = isApprove ? 27000 : 2000;
  const body = Buffer.from(JSON.stringify(payload), 'utf8');

  const req = http.request({
    hostname: '127.0.0.1',
    port: meta.port,
    path: endpoint,
    method: 'POST',
    timeout: timeoutMs,
    headers: {
      'Content-Type': 'application/json',
      'Content-Length': body.length,
      'X-Seam-Token': meta.token,
    },
  }, (res) => {
    let out = '';
    res.setEncoding('utf8');
    res.on('data', (c) => { out += c; });
    res.on('end', () => {
      try {
        const parsed = out ? JSON.parse(out) : null;
        return done(parsed);
      } catch (_) {
        return done(null);
      }
    });
  });

  req.on('timeout', () => { req.destroy(); done(null); });
  req.on('error', () => done(null));
  req.write(body);
  req.end();
});