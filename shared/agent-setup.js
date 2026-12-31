// Seam (fork of TwinDesk) — Copyright (C) 2026 inukaasith & Seam contributors. GPL-3.0, see LICENSE.
// Universal AI Agent hook detector & 1-click installer for Antigravity, Claude Code, Cursor,
// Gemini CLI, Windsurf, GitHub Copilot, and Codex CLI. Safely merges/removes only Seam's hook
// entries while preserving every other setting and user hook.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const MARKER = 'agent-hook.js';

const AGENTS = [
  { id: 'antigravity', label: 'Antigravity', dir: (h) => path.join(h, '.gemini', 'config'), file: (h) => path.join(h, '.gemini', 'config', 'hooks.json'), kind: 'antigravity' },
  { id: 'claude', label: 'Claude Code', dir: (h) => path.join(h, '.claude'), file: (h) => path.join(h, '.claude', 'settings.json'), kind: 'claude' },
  { id: 'cursor', label: 'Cursor', dir: (h) => path.join(h, '.cursor'), file: (h) => path.join(h, '.cursor', 'hooks.json'), kind: 'cursor' },
  { id: 'gemini', label: 'Gemini CLI', dir: (h) => path.join(h, '.gemini'), file: (h) => path.join(h, '.gemini', 'settings.json'), kind: 'gemini' },
  { id: 'windsurf', label: 'Windsurf', dir: (h) => path.join(h, '.codeium', 'windsurf'), file: (h) => path.join(h, '.codeium', 'windsurf', 'hooks.json'), kind: 'windsurf' },
  { id: 'copilot', label: 'Copilot', dir: (h) => path.join(h, '.copilot'), file: (h) => path.join(h, '.copilot', 'hooks.json'), kind: 'copilot' },
  { id: 'codex', label: 'Codex CLI', dir: (h) => path.join(h, '.codex'), file: (h) => path.join(h, '.codex', 'config.toml'), kind: 'codex' },
];

const LABELS = Object.fromEntries(AGENTS.map((a) => [a.id, a.label]));

function defaultHookPath() {
  return path.join(__dirname, 'agent-hook.js');
}

function cmdFor(agentId, hookPath) {
  const hp = hookPath || defaultHookPath();
  return `node "${hp}" --agent=${agentId}`;
}

function readJson(file) {
  try {
    const raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').trim();
    return raw ? JSON.parse(raw) : {};
  } catch (_) {
    return {};
  }
}

function writeJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(obj, null, 2) + '\n', 'utf8');
}

function isSeamCmd(s) {
  return typeof s === 'string' && s.includes(MARKER);
}

function isConnected(agent, home) {
  const file = agent.file(home);
  if (!fs.existsSync(file)) return false;
  try {
    const raw = fs.readFileSync(file, 'utf8');
    if (agent.kind === 'codex') return raw.includes(MARKER);
    return raw.includes(MARKER) && (raw.includes(`--agent=${agent.id}`) || agent.id === 'antigravity');
  } catch (_) {
    return false;
  }
}

function listAgents({ home = os.homedir(), hookPath = defaultHookPath() } = {}) {
  return AGENTS.map((a) => ({
    id: a.id,
    label: a.label,
    installed: fs.existsSync(a.dir(home)),
    connected: isConnected(a, home),
    configPath: a.file(home),
    hookPath,
  }));
}

function filterNestedHooks(arr) {
  if (!Array.isArray(arr)) return [];
  const out = [];
  for (const entry of arr) {
    if (!entry || typeof entry !== 'object') continue;
    if (Array.isArray(entry.hooks)) {
      const kept = entry.hooks.filter((h) => !(h && isSeamCmd(h.command)));
      if (kept.length) out.push({ ...entry, hooks: kept });
    } else if (!isSeamCmd(entry.command)) {
      out.push(entry);
    }
  }
  return out;
}

function setNestedHooks(obj, events, cmd, enable, { wrapKey = null, withMatcher = true } = {}) {
  const root = wrapKey ? (obj[wrapKey] && typeof obj[wrapKey] === 'object' ? { ...obj[wrapKey] } : {}) : { ...obj };
  for (const ev of events) {
    const cleaned = filterNestedHooks(root[ev]);
    if (enable) {
      const hookObj = { type: 'command', command: cmd, timeout: ev.toLowerCase().includes('pre') || ev === 'BeforeTool' ? 60 : 5 };
      cleaned.push(withMatcher ? { matcher: '*', hooks: [hookObj] } : { hooks: [hookObj] });
    }
    if (cleaned.length) root[ev] = cleaned;
    else delete root[ev];
  }
  if (wrapKey) {
    const next = { ...obj };
    if (Object.keys(root).length) next[wrapKey] = root;
    else delete next[wrapKey];
    return next;
  }
  return root;
}

function setFlatHooks(obj, events, cmd, enable, { version = 1 } = {}) {
  const hooks = obj.hooks && typeof obj.hooks === 'object' ? { ...obj.hooks } : {};
  for (const ev of events) {
    const list = Array.isArray(hooks[ev]) ? hooks[ev].filter((h) => !(h && isSeamCmd(h.command))) : [];
    if (enable) list.push({ command: cmd });
    if (list.length) hooks[ev] = list;
    else delete hooks[ev];
  }
  const next = { ...obj };
  if (version != null && next.version == null) next.version = version;
  next.hooks = hooks;
  return next;
}

function setCodexHook(file, hookPath, enable) {
  let raw = '';
  try { raw = fs.readFileSync(file, 'utf8'); } catch (_) {}
  const lines = raw ? raw.split(/\r?\n/) : [];
  const filtered = lines.filter((l) => !(l.includes(MARKER) && /^\s*notify\s*=/.test(l)));
  if (enable) {
    const escaped = hookPath.replace(/\\/g, '\\\\');
    filtered.push(`notify = ["node", "${escaped}", "--agent=codex"]`);
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, filtered.filter((l, i, a) => !(i === a.length - 1 && l === '')).join('\n') + '\n', 'utf8');
}

function setAgentHook(agentId, enable, { home = os.homedir(), hookPath = defaultHookPath() } = {}) {
  const agent = AGENTS.find((a) => a.id === agentId);
  if (!agent) return { ok: false, error: 'Unknown agent: ' + agentId };
  const file = agent.file(home);
  const cmd = cmdFor(agent.id, hookPath);
  try {
    if (agent.kind === 'antigravity') {
      const cur = readJson(file);
      const next = setNestedHooks(cur, ['SessionStart', 'PreInvocation', 'PreToolUse', 'PostToolUse', 'Stop'], cmd, !!enable, { wrapKey: 'hooks', withMatcher: false });
      writeJson(file, next);
    } else if (agent.kind === 'claude') {
      const cur = readJson(file);
      const next = setNestedHooks(cur, ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop'], cmd, !!enable, { wrapKey: 'hooks', withMatcher: true });
      writeJson(file, next);
    } else if (agent.kind === 'gemini') {
      const cur = readJson(file);
      const next = setNestedHooks(cur, ['SessionStart', 'BeforeAgent', 'BeforeTool', 'AfterTool', 'SessionEnd'], cmd, !!enable, { wrapKey: 'hooks', withMatcher: true });
      writeJson(file, next);
    } else if (agent.kind === 'cursor') {
      const cur = readJson(file);
      const next = setFlatHooks(cur, ['beforeSubmitPrompt', 'beforeShellExecution', 'beforeMCPExecution', 'beforeReadFile', 'afterFileEdit', 'stop'], cmd, !!enable, { version: 1 });
      writeJson(file, next);
    } else if (agent.kind === 'windsurf') {
      const cur = readJson(file);
      const next = setFlatHooks(cur, ['pre_user_prompt', 'pre_run_command', 'post_run_command', 'pre_write_code', 'post_write_code', 'pre_read_code', 'post_cascade_response'], cmd, !!enable, { version: null });
      writeJson(file, next);
    } else if (agent.kind === 'copilot') {
      const cur = readJson(file);
      const next = setFlatHooks(cur, ['sessionStart', 'userPromptSubmitted', 'preToolUse', 'postToolUse', 'sessionEnd'], cmd, !!enable, { version: 1 });
      writeJson(file, next);
    } else if (agent.kind === 'codex') {
      setCodexHook(file, hookPath, !!enable);
    }
    return { ok: true, agents: listAgents({ home, hookPath }) };
  } catch (e) {
    return { ok: false, error: e.message || String(e) };
  }
}

module.exports = { AGENTS, LABELS, listAgents, setAgentHook, defaultHookPath };
