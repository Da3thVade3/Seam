// Seam (fork of TwinDesk) — Copyright (C) 2026 inukaasith & Seam contributors. GPL-3.0, see LICENSE.
// Agent Live Bridge: receives documented Antigravity lifecycle hooks (SessionStart, PreToolUse,
// PostToolUse, Stop) over a localhost-only authenticated HTTP bridge, then:
//   1. Drives Windows taskbar progress (ITaskbarList3 via Electron setProgressBar) so Mac Island &
//      Dock's top Dynamic Island pill fills with live task progress automatically.
//   2. Broadcasts live progress, step checklists, and interactive Approve / Deny prompts to every
//      connected Android phone & tablet (Galaxy S24, Tab S6 Lite) over Seam's encrypted mesh.
'use strict';

const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const agentSetup = require('./agent-setup.js');

const T_STATE = 'agent.state';
const T_ASK = 'agent.ask';
const T_DESKTOP_ASK = 'agent.desktop_ask';
const T_REPLY = 'agent.reply';

const APPROVE_MODES = ['off', 'elevated', 'commands', 'all'];
const APPROVAL_TIMEOUT_MS = 55000;
const DONE_CLEAR_MS = 8000;

const SHELL_TOOLS = new Set(['run_command', 'Bash', 'bash', 'run_shell_command', 'shell', 'execute_command', 'terminal', 'run_in_terminal', 'beforeShellExecution', 'pre_run_command']);
const WRITE_TOOLS = new Set(['write_file', 'Write', 'create_file', 'write_to_file']);
const EDIT_TOOLS = new Set(['edit_file', 'Edit', 'MultiEdit', 'NotebookEdit', 'replace', 'replace_file_content', 'multi_replace_file_content', 'pre_write_code', 'afterFileEdit']);
const READ_TOOLS = new Set(['read_file', 'Read', 'view_file', 'pre_read_code', 'beforeReadFile']);
const WEB_TOOLS = new Set(['search_web', 'WebSearch', 'WebFetch', 'google_web_search']);
const SUBAGENT_TOOLS = new Set(['invoke_subagent', 'Task', 'Agent']);

function trim(s, n = 140) {
  const v = String(s || '').replace(/\s+/g, ' ').trim();
  return v.length > n ? v.slice(0, n - 1) + '…' : v;
}

function summarizeTool(toolCall) {
  if (!toolCall || typeof toolCall !== 'object') return { tool: 'action', summary: 'Running agent action', detail: '' };
  const name = String(toolCall.name || 'action');
  const args = (toolCall.args && typeof toolCall.args === 'object') ? toolCall.args : {};
  const cmdStr = args.CommandLine || args.command || args.cmd || '';
  const pathStr = args.Path || args.file_path || args.path || args.target_file || '';
  if (SHELL_TOOLS.has(name)) {
    const cmd = trim(cmdStr, 180);
    const sum = trim(args.toolSummary || args.description || '', 80);
    return { tool: name, summary: sum || 'Run terminal command', detail: cmd };
  }
  if (WRITE_TOOLS.has(name) || EDIT_TOOLS.has(name)) {
    const base = pathStr ? path.basename(String(pathStr)) : 'file';
    return { tool: name, summary: (WRITE_TOOLS.has(name) ? 'Write ' : 'Edit ') + base, detail: trim(pathStr, 160) };
  }
  if (READ_TOOLS.has(name)) {
    const base = pathStr ? path.basename(String(pathStr)) : 'file';
    return { tool: name, summary: 'Reading ' + base, detail: '' };
  }
  if (WEB_TOOLS.has(name)) {
    return { tool: name, summary: 'Searching web', detail: trim(args.query || args.url || '', 120) };
  }
  if (SUBAGENT_TOOLS.has(name)) {
    return { tool: name, summary: 'Subagent: ' + trim(args.Role || args.TypeName || args.description || 'worker', 60), detail: '' };
  }
  return { tool: name, summary: name.replace(/_/g, ' '), detail: trim(cmdStr || pathStr || '', 140) };
}

function normPath(p) {
  return String(p || '').replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
}

function isOutsideWorkspace(filePath, payload) {
  if (!filePath || !payload || typeof payload !== 'object') return false;
  const target = normPath(filePath);
  if (!target) return false;
  const roots = [];
  if (Array.isArray(payload.workspacePaths)) {
    for (const w of payload.workspacePaths) if (w) roots.push(normPath(w));
  }
  if (payload.artifactDirectoryPath) roots.push(normPath(payload.artifactDirectoryPath));
  if (!roots.length) return false;
  return !roots.some((r) => target === r || target.startsWith(r + '\\'));
}

function isSandboxBypass(toolCall) {
  if (!toolCall || typeof toolCall !== 'object') return false;
  return String(toolCall.name || '') === 'run_command' && !!(toolCall.args && toolCall.args.BypassSandbox === true);
}

function needsApproval(toolCall, mode, payload) {
  if (!toolCall || mode === 'off') return false;
  if (isSandboxBypass(toolCall)) return false; // handled via instant desktopAsk (0s laptop delay, zero double-prompt)
  const name = String(toolCall.name || '');
  const args = (toolCall.args && typeof toolCall.args === 'object') ? toolCall.args : {};
  const filePath = args.Path || args.file_path || args.path || args.target_file || '';
  const cmd = String(args.CommandLine || args.command || args.cmd || '');
  if (name === 'update_steps' || name === 'update_focus' || WEB_TOOLS.has(name)) return false;
  if (READ_TOOLS.has(name)) return isOutsideWorkspace(filePath, payload);
  const isShell = SHELL_TOOLS.has(name);
  const isWriteOrEdit = WRITE_TOOLS.has(name) || EDIT_TOOLS.has(name);
  if (mode === 'all') return isShell || isWriteOrEdit;
  if (mode === 'commands') {
    if (isShell) return true;
    if (isWriteOrEdit && isOutsideWorkspace(filePath, payload)) return true;
    return false;
  }
  // Default 'elevated': destructive commands inside workspace, or file edits/writes outside the active workspace.
  if (isWriteOrEdit && isOutsideWorkspace(filePath, payload)) return true;
  if (isShell) {
    if (/\b(rm|del|Remove-Item|git\s+push|git\s+reset|gh\s+workflow|gh\s+release|adb\s+.*install|shutdown|Stop-Process|taskkill)\b/i.test(cmd)) return true;
  }
  return false;
}

class AgentBridge {
  // opts: { dir, settings, broadcast(msg), hasPhone(), getMainWin(), createProgressWin?(), onChange() }
  constructor(opts) {
    Object.assign(this, opts);
    this.token = crypto.randomBytes(24).toString('hex');
    this.file = path.join(this.dir, 'agent-bridge.json');
    this.server = null;
    this.port = 0;
    this.progWin = null;
    this.clearTimer = null;
    this.pendingWait = null; // { id, resolve, timer }
    this.approveQueue = []; // FIFO queue so parallel tool calls never supersede each other
    this.state = this._empty();
  }

  _empty() {
    return {
      active: false,
      agent: '',
      agentLabel: '',
      status: 'idle', // 'idle' | 'working' | 'waiting' | 'done' | 'error'
      title: '',
      focus: '',
      steps: [],
      done: 0,
      total: 0,
      progress: -1, // 0..100, or -1 indeterminate
      pending: null, // { id, tool, summary, detail, expiresAt, agent, agentLabel }
      desktopAsk: null, // { id, tool, summary, detail, at, agent, agentLabel } — BypassSandbox prompt shown on PC
      updatedAt: 0,
    };
  }

  approveMode() {
    const m = this.settings && this.settings.agent && this.settings.agent.approveMode;
    return APPROVE_MODES.includes(m) ? m : 'elevated';
  }

  start() {
    if (this.server) return Promise.resolve();
    return new Promise((resolve) => {
      const srv = http.createServer((req, res) => this._http(req, res));
      srv.on('error', (e) => { console.warn('[agent-bridge] server error:', e.message); resolve(); });
      srv.listen(0, '127.0.0.1', () => {
        const addr = srv.address();
        this.server = srv;
        this.port = addr && addr.port ? addr.port : 0;
        this._writeMeta();
        console.log(`[agent-bridge] listening on 127.0.0.1:${this.port}`);
        resolve();
      });
    });
  }

  _writeMeta() {
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify({ port: this.port, token: this.token, pid: process.pid }), { encoding: 'utf8', mode: 0o600 });
    } catch (e) {
      console.warn('[agent-bridge] write meta:', e.message);
    }
  }

  stop() {
    clearTimeout(this.clearTimer);
    while (this.approveQueue.length) {
      const q = this.approveQueue.shift();
      q.resolve({ decision: 'ask', reason: 'Seam stopped' });
    }
    this._resolvePending('ask', 'Seam stopped');
    this._clearTaskbar();
    if (this.server) {
      try { this.server.close(); } catch (_) {}
      this.server = null;
    }
    try { fs.unlinkSync(this.file); } catch (_) {}
  }

  // Called when a phone/tablet connects so it sees any currently active task immediately.
  sendTo(sendFn) {
    if (!sendFn) return;
    if (this.state.active || this.state.pending) {
      sendFn({ t: T_STATE, ...this.state });
    }
  }

  // Called when a phone/tablet replies to an approval prompt (or from desktop UI).
  onReply(m, fromName = '') {
    if (!m || typeof m.id !== 'string') return false;
    const dec = m.decision === 'allow' ? 'allow' : m.decision === 'deny' ? 'deny' : 'ask';
    if (!this.pendingWait || this.pendingWait.id !== m.id) return false;
    const reason = fromName
      ? (dec === 'allow' ? `Approved from ${fromName}` : dec === 'deny' ? `Denied from ${fromName}` : `Deferred to PC from ${fromName}`)
      : '';
    this._resolvePending(dec, reason);
    return true;
  }

  setAgentHook(agentId, enable) {
    const r = agentSetup.setAgentHook(agentId, enable);
    if (this.onChange) this.onChange();
    return r;
  }

  view() {
    return {
      ...this.state,
      port: this.port,
      approveMode: this.approveMode(),
      agents: agentSetup.listAgents(),
    };
  }

  _http(req, res) {
    const auth = req.headers['x-seam-token'];
    if (!auth || auth !== this.token) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      return res.end('{"error":"forbidden"}');
    }
    if (req.method !== 'POST') {
      res.writeHead(405);
      return res.end();
    }
    let body = '';
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 256 * 1024) { req.destroy(); return; }
      body += chunk;
    });
    req.on('end', () => {
      let payload = {};
      try { payload = body ? JSON.parse(body) : {}; } catch (_) {}
      if (req.url === '/event') {
        this.handleEvent(payload);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end('{}');
      }
      if (req.url === '/approve') {
        this.handleApprove(payload).then((out) => {
          if (!res.writableEnded) {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(out));
          }
        }).catch(() => {
          if (!res.writableEnded) {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end('{"decision":"ask"}');
          }
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });
  }

  handleEvent(payload) {
    const ev = String((payload && payload.hookEventName) || '');
    clearTimeout(this.clearTimer);
    this.clearTimer = null;

    const agId = (payload && typeof payload.agent === 'string' && payload.agent) ? payload.agent : (this.state.agent || 'antigravity');
    const agLabel = (payload && typeof payload.agentLabel === 'string' && payload.agentLabel)
      ? payload.agentLabel
      : (agentSetup.LABELS[agId] || this.state.agentLabel || 'Antigravity');

    if (payload && payload.lastUserInput && !this.state.title) {
      this.state.title = trim(payload.lastUserInput, 90);
    }

    if (ev === 'SessionStart') {
      this.state = this._empty();
      this.state.agent = agId;
      this.state.agentLabel = agLabel;
      this.state.updatedAt = Date.now();
      this._push();
      return;
    }

    this.state.agent = agId;
    this.state.agentLabel = agLabel;

    if (ev === 'PreInvocation') {
      if (payload.lastUserInput) this.state.title = trim(payload.lastUserInput, 90);
      this.state.active = true;
      if (this.state.status !== 'waiting') this.state.status = 'working';
      if (!this.state.focus) this.state.focus = 'Thinking…';
      this.state.updatedAt = Date.now();
      this._push();
      return;
    }

    if (ev === 'PreToolUse' || ev === 'PostToolUse') {
      const tc = payload && payload.toolCall;
      const name = tc && tc.name;
      const args = (tc && tc.args && typeof tc.args === 'object') ? tc.args : {};
      if (payload && payload.lastUserInput) this.state.title = trim(payload.lastUserInput, 90);
      this.state.active = true;
      if (this.state.status !== 'waiting') this.state.status = 'working';

      if (ev === 'PostToolUse') {
        this.state.desktopAsk = null;
        if (this.state.status === 'waiting' && !this.state.pending) this.state.status = 'working';
      }
      if (name === 'update_steps' && Array.isArray(args.steps)) {
        const steps = args.steps.slice(0, 12).map((s) => ({
          title: trim(s && s.title, 80),
          status: String((s && s.status) || 'pending'),
        }));
        const total = steps.length;
        const done = steps.filter((s) => s.status === 'done' || s.status === 'skipped').length;
        const cur = steps.find((s) => s.status === 'in_progress');
        this.state.steps = steps;
        this.state.total = total;
        this.state.done = done;
        this.state.progress = total > 0 ? Math.round((done / total) * 100) : -1;
        if (cur && cur.title) this.state.focus = cur.title;
      } else if (name === 'update_focus' && typeof args.focus === 'string') {
        this.state.focus = trim(args.focus, 90);
      } else if (ev === 'PreToolUse') {
        const info = summarizeTool(tc);
        if (info.summary) this.state.focus = info.summary;
      } else if (ev === 'PostToolUse' && payload.error) {
        this.state.focus = 'Error: ' + trim(payload.error, 80);
      }
      this.state.updatedAt = Date.now();
      this._push();
      return;
    }

    if (ev === 'Stop') {
      this._resolvePending('ask', 'Turn ended');
      const hadError = payload && (payload.terminationReason === 'ERROR' || !!payload.error);
      this.state.active = false;
      this.state.status = hadError ? 'error' : 'done';
      this.state.focus = hadError ? ('Stopped: ' + trim(payload.error || 'Error', 80)) : 'Task complete';
      if (this.state.total > 0 && !hadError) {
        this.state.done = this.state.total;
        this.state.progress = 100;
      } else {
        this.state.progress = hadError ? 0 : 100;
      }
      this.state.pending = null;
      this.state.desktopAsk = null;
      this.state.updatedAt = Date.now();
      this._push();
      this.clearTimer = setTimeout(() => {
        if (!this.state.active && !this.state.pending) {
          this.state = this._empty();
          this._push();
        }
      }, DONE_CLEAR_MS);
    }
  }

  handleApprove(payload) {
    this.handleEvent({ ...payload, hookEventName: 'PreToolUse' });
    const tc = payload && payload.toolCall;
    const mode = this.approveMode();
    if (mode === 'off') return Promise.resolve({});

    // OS-sandbox elevation (BypassSandbox: true): Antigravity always shows its own desktop dialog.
    // Don't double-prompt or hold the hook — alert connected phones/tablets with a 1-tap
    // "Open Laptop Screen" notification so the user can approve from another room, while desktop
    // gets the native dialog immediately with 0ms delay.
    if (isSandboxBypass(tc)) {
      const info = summarizeTool(tc);
      const id = crypto.randomBytes(8).toString('hex');
      this.state.active = true;
      this.state.status = 'waiting';
      this.state.focus = 'Desktop approval needed: ' + info.summary;
      this.state.desktopAsk = { id, tool: info.tool, summary: info.summary, detail: info.detail, at: Date.now(), agent: this.state.agent || 'antigravity', agentLabel: this.state.agentLabel || 'Antigravity' };
      this.state.updatedAt = Date.now();
      console.log(`[agent-bridge] desktop_ask ${id}: ${info.summary}`);
      this._push(false, true);
      return Promise.resolve({});
    }

    if (!needsApproval(tc, mode, payload) || !this.hasPhone || !this.hasPhone()) {
      return Promise.resolve({});
    }
    const info = summarizeTool(tc);
    return new Promise((resolve) => {
      this.approveQueue.push({ info, resolve });
      if (!this.pendingWait) this._nextApprove();
    });
  }

  _nextApprove() {
    if (this.pendingWait || !this.approveQueue.length) return;
    const item = this.approveQueue.shift();
    const id = crypto.randomBytes(8).toString('hex');
    const pending = {
      id,
      tool: item.info.tool,
      summary: item.info.summary,
      detail: item.info.detail,
      agent: this.state.agent || 'antigravity',
      agentLabel: this.state.agentLabel || 'Antigravity',
      expiresAt: Date.now() + APPROVAL_TIMEOUT_MS,
    };
    this.state.active = true;
    this.state.status = 'waiting';
    this.state.focus = 'Approval needed: ' + item.info.summary;
    this.state.pending = pending;
    this.state.desktopAsk = null;
    this.state.updatedAt = Date.now();
    console.log(`[agent-bridge] ask ${id}: ${item.info.summary}`);
    this._push(true, false);
    if (this.notifyDesktop) {
      try { this.notifyDesktop(pending); } catch (_) {}
    }

    const timer = setTimeout(() => {
      console.log(`[agent-bridge] ask ${id}: timed out after ${APPROVAL_TIMEOUT_MS}ms`);
      this._resolvePending('ask', 'Timed out waiting for phone');
    }, APPROVAL_TIMEOUT_MS);
    this.pendingWait = { id, resolve: item.resolve, timer };
  }

  _resolvePending(decision, reason = '') {
    const w = this.pendingWait;
    if (!w) return;
    this.pendingWait = null;
    clearTimeout(w.timer);
    console.log(`[agent-bridge] reply ${w.id}: ${decision}${reason ? ' (' + reason + ')' : ''}`);
    this.state.pending = null;
    if (this.state.status === 'waiting') {
      this.state.status = 'working';
      this.state.focus = decision === 'allow' ? 'Approved — running…' : decision === 'deny' ? 'Denied by user' : 'Continuing on PC…';
    }
    this.state.updatedAt = Date.now();
    this._push();
    const out = { decision };
    if (reason) out.reason = reason;
    w.resolve(out);
    if (this.approveQueue.length) this._nextApprove();
  }

  _push(isAsk = false, isDesktopAsk = false) {
    this._syncTaskbar();
    if (this.broadcast) {
      this.broadcast({ t: T_STATE, ...this.state });
      if (isAsk && this.state.pending) this.broadcast({ t: T_ASK, ...this.state.pending, title: this.state.title });
      if (isDesktopAsk && this.state.desktopAsk) this.broadcast({ t: T_DESKTOP_ASK, ...this.state.desktopAsk, title: this.state.title });
    }
    if (this.onChange) this.onChange();
  }

  syncTaskbar() {
    this._syncTaskbar();
  }

  _syncTaskbar() {
    const mainWin = this.getMainWin ? this.getMainWin() : null;
    const hasVisibleMain = !!(mainWin && !mainWin.isDestroyed() && mainWin.isVisible());

    if (!this.state.active && !this.state.pending) {
      this._clearTaskbar();
      return;
    }

    let val = 0.5;
    let mode = 'indeterminate';
    if (this.state.status === 'waiting') {
      val = this.state.progress > 0 ? Math.max(0.1, Math.min(0.99, this.state.progress / 100)) : 0.5;
      mode = 'paused';
    } else if (this.state.status === 'error') {
      val = 1;
      mode = 'error';
    } else if (this.state.total > 0) {
      val = Math.max(0.06, Math.min(0.99, this.state.done / this.state.total));
      mode = 'normal';
    }

    const label = `${this.state.agentLabel || 'AI Agent'} · ${this.state.focus || 'Working…'}`;
    if (hasVisibleMain) {
      this._destroyProgWin();
      try {
        if (mainWin.setTitle) mainWin.setTitle(label);
        mainWin.setProgressBar(val, { mode });
      } catch (_) {}
      return;
    }

    // Main window is hidden in system tray: keep a tiny minimized taskbar button alive while the
    // agent works so Mac Island & Dock (ITaskbarList3) tracks the progress bar in the top pill!
    if (!this.progWin || this.progWin.isDestroyed()) {
      if (this.createProgressWin) this.progWin = this.createProgressWin();
    }
    if (this.progWin && !this.progWin.isDestroyed()) {
      try {
        if (this.progWin.setTitle) this.progWin.setTitle(label);
        this.progWin.setProgressBar(val, { mode });
      } catch (_) {}
    }
  }

  _clearTaskbar() {
    const mainWin = this.getMainWin ? this.getMainWin() : null;
    if (mainWin && !mainWin.isDestroyed()) {
      try { mainWin.setProgressBar(-1); } catch (_) {}
      try { if (mainWin.setTitle) mainWin.setTitle('Seam'); } catch (_) {}
    }
    this._destroyProgWin();
  }

  _destroyProgWin() {
    if (this.progWin && !this.progWin.isDestroyed()) {
      try { this.progWin.setProgressBar(-1); } catch (_) {}
      try { this.progWin.destroy(); } catch (_) {}
    }
    this.progWin = null;
  }
}

module.exports = { AgentBridge, summarizeTool, needsApproval, isSandboxBypass, APPROVE_MODES, T_STATE, T_ASK, T_DESKTOP_ASK, T_REPLY };
