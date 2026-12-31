#!/usr/bin/env node
// Seam (fork of TwinDesk) — Universal AI Agent lifecycle hook client (zero dependencies).
// Works with Antigravity, Claude Code, Cursor, Gemini CLI, Windsurf (Cascade), GitHub Copilot,
// and Codex CLI. Normalizes each agent's hook payload into Seam's unified bridge schema and
// formats Seam's approval decision back into the exact response schema that agent expects.
'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');

const appData = process.env.APPDATA || path.join(process.env.USERPROFILE || '', 'AppData', 'Roaming');
const metaPath = path.join(appData, 'Seam', 'agent-bridge.json');

const LABELS = {
  antigravity: 'Antigravity',
  claude: 'Claude Code',
  cursor: 'Cursor',
  gemini: 'Gemini CLI',
  windsurf: 'Windsurf',
  copilot: 'Copilot',
  codex: 'Codex CLI',
};

function parseCliAgent(argv) {
  for (const a of argv) {
    if (a.startsWith('--agent=')) return a.slice(8).toLowerCase();
  }
  return '';
}

function detectAgent(raw, cliAgent) {
  if (cliAgent) return cliAgent;
  if (raw && typeof raw.agent === 'string' && raw.agent) return raw.agent.toLowerCase();
  if (raw && typeof raw.agent_action_name === 'string') return 'windsurf';
  if (raw && raw.type === 'agent-turn-complete') return 'codex';
  const ev = String((raw && (raw.hook_event_name || raw.hookEventName)) || '');
  if (/^(beforeShellExecution|beforeMCPExecution|beforeReadFile|afterFileEdit|beforeSubmitPrompt|stop)$/.test(ev)) return 'cursor';
  if (/^(BeforeTool|AfterTool|BeforeAgent|SessionEnd)$/.test(ev)) return 'gemini';
  if (/^(preToolUse|postToolUse|sessionStart|userPromptSubmitted|sessionEnd)$/.test(ev)) return 'copilot';
  if (raw && (typeof raw.hook_event_name === 'string' || typeof raw.tool_name === 'string')) return 'claude';
  return 'antigravity';
}

function normalizePayload(raw, cliAgent) {
  const p = (raw && typeof raw === 'object') ? raw : {};
  const agent = detectAgent(p, cliAgent);
  const agentLabel = LABELS[agent] || (agent.charAt(0).toUpperCase() + agent.slice(1));

  // Codex CLI notify payload
  if (agent === 'codex' || p.type === 'agent-turn-complete') {
    const prompt = Array.isArray(p['input-messages']) ? p['input-messages'][p['input-messages'].length - 1] : '';
    return {
      agent: 'codex',
      agentLabel: LABELS.codex,
      hookEventName: 'Stop',
      lastUserInput: typeof prompt === 'string' ? prompt : '',
      workspacePaths: p.cwd ? [p.cwd] : [],
    };
  }

  // Windsurf (Cascade) hooks
  if (agent === 'windsurf' || typeof p.agent_action_name === 'string') {
    const act = String(p.agent_action_name || '');
    const ti = (p.tool_info && typeof p.tool_info === 'object') ? p.tool_info : {};
    const ws = ti.cwd ? [ti.cwd] : [];
    if (act === 'pre_user_prompt') {
      return { agent, agentLabel, hookEventName: 'PreInvocation', lastUserInput: ti.user_prompt || '', workspacePaths: ws };
    }
    if (act === 'post_cascade_response') {
      return { agent, agentLabel, hookEventName: 'Stop', workspacePaths: ws };
    }
    const isPost = act.startsWith('post_');
    const toolName = act.includes('command') ? 'run_command' : act.includes('write') ? 'edit_file' : act.includes('read') ? 'read_file' : act;
    const args = {
      CommandLine: ti.command_line || ti.command || '',
      Path: ti.file_path || ti.path || '',
    };
    return {
      agent,
      agentLabel,
      hookEventName: isPost ? 'PostToolUse' : 'PreToolUse',
      toolCall: { name: toolName, args },
      workspacePaths: ws,
    };
  }

  // Already Antigravity native shape
  if (p.toolCall && typeof p.toolCall === 'object' && p.hookEventName) {
    return { ...p, agent, agentLabel };
  }

  // Claude Code / Cursor / Gemini CLI / Copilot
  const rawEv = String(p.hook_event_name || p.hookEventName || '');
  let ev = rawEv;
  if (/^(SessionStart|sessionStart)$/.test(rawEv)) ev = 'SessionStart';
  else if (/^(PreInvocation|UserPromptSubmit|BeforeAgent|beforeSubmitPrompt|userPromptSubmitted)$/.test(rawEv)) ev = 'PreInvocation';
  else if (/^(PreToolUse|BeforeTool|preToolUse|beforeShellExecution|beforeMCPExecution|beforeReadFile)$/.test(rawEv)) ev = 'PreToolUse';
  else if (/^(PostToolUse|AfterTool|postToolUse|afterFileEdit)$/.test(rawEv)) ev = 'PostToolUse';
  else if (/^(Stop|SessionEnd|sessionEnd|stop)$/.test(rawEv)) ev = 'Stop';

  let toolName = p.tool_name || p.toolName || (p.toolCall && p.toolCall.name) || '';
  if (!toolName) {
    if (rawEv === 'beforeShellExecution') toolName = 'run_command';
    else if (rawEv === 'beforeReadFile') toolName = 'read_file';
    else if (rawEv === 'afterFileEdit') toolName = 'edit_file';
    else if (rawEv === 'beforeMCPExecution') toolName = p.mcp_tool_name || 'mcp_tool';
  }
  let rawArgs = p.tool_input || p.toolArgs || (p.toolCall && p.toolCall.args) || {};
  if (typeof rawArgs === 'string') {
    try { rawArgs = JSON.parse(rawArgs); } catch (_) { rawArgs = { raw: rawArgs }; }
  }
  const args = {
    ...(rawArgs && typeof rawArgs === 'object' ? rawArgs : {}),
    CommandLine: rawArgs.CommandLine || rawArgs.command || rawArgs.cmd || p.command || '',
    Path: rawArgs.Path || rawArgs.file_path || rawArgs.path || rawArgs.target_file || p.file_path || '',
    toolSummary: rawArgs.toolSummary || rawArgs.description || '',
    query: rawArgs.query || rawArgs.url || '',
  };
  const ws = Array.isArray(p.workspacePaths) ? p.workspacePaths
    : Array.isArray(p.workspace_roots) ? p.workspace_roots
      : p.cwd ? [p.cwd] : [];

  return {
    agent,
    agentLabel,
    hookEventName: ev,
    toolCall: toolName ? { name: String(toolName), args } : undefined,
    lastUserInput: p.lastUserInput || p.prompt || '',
    workspacePaths: ws,
    error: p.error || '',
    terminationReason: p.terminationReason || '',
  };
}

function formatDecision(agent, obj) {
  if (!obj || typeof obj !== 'object' || typeof obj.decision !== 'string' || !obj.decision) {
    return { code: 0, stdout: '', stderr: '' };
  }
  const decision = obj.decision; // 'allow' | 'deny' | 'ask'
  const reason = obj.reason || '';

  if (agent === 'windsurf') {
    if (decision === 'deny') return { code: 2, stdout: '', stderr: reason || 'Denied from Seam' };
    return { code: 0, stdout: '', stderr: '' };
  }
  if (agent === 'claude') {
    return {
      code: 0,
      stdout: JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: decision,
          permissionDecisionReason: reason || undefined,
        },
      }),
      stderr: '',
    };
  }
  if (agent === 'cursor') {
    return {
      code: 0,
      stdout: JSON.stringify({
        permission: decision,
        userMessage: reason || undefined,
      }),
      stderr: '',
    };
  }
  if (agent === 'copilot') {
    return {
      code: 0,
      stdout: JSON.stringify({
        permissionDecision: decision,
        permissionDecisionReason: reason || undefined,
      }),
      stderr: '',
    };
  }
  // Antigravity & Gemini CLI
  return { code: 0, stdout: JSON.stringify(obj), stderr: '' };
}

function finish(agent, obj) {
  const out = formatDecision(agent, obj);
  if (out.stderr) process.stderr.write(out.stderr + '\n');
  if (out.stdout) process.stdout.write(out.stdout);
  process.exit(out.code);
}

if (require.main === module) {
  const cliAgent = parseCliAgent(process.argv.slice(2));
  // Codex passes the JSON payload as a trailing positional argument rather than stdin.
  const argPayload = process.argv.slice(2).find((a) => a.startsWith('{'));

  const run = (rawText) => {
    let meta;
    try {
      meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      if (!meta || !meta.port || !meta.token) return process.exit(0);
    } catch (_) {
      return process.exit(0);
    }

    let rawObj = {};
    try { rawObj = rawText ? JSON.parse(rawText) : {}; } catch (_) {}
    const payload = normalizePayload(rawObj, cliAgent);
    const agent = payload.agent;

    const ev = String(payload.hookEventName || '');
    const tcName = payload.toolCall && payload.toolCall.name;
    const isApprove = ev === 'PreToolUse' && tcName && tcName !== 'update_steps' && tcName !== 'update_focus' && tcName !== 'search_web';
    const endpoint = isApprove ? '/approve' : '/event';
    const timeoutMs = isApprove ? 58000 : 2000;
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
          return finish(agent, parsed);
        } catch (_) {
          return finish(agent, null);
        }
      });
    });

    req.on('timeout', () => { req.destroy(); finish(agent, null); });
    req.on('error', () => finish(agent, null));
    req.write(body);
    req.end();
  };

  if (argPayload) {
    run(argPayload);
  } else {
    let raw = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => { raw += c; });
    process.stdin.on('end', () => run(raw));
  }
}

module.exports = { normalizePayload, formatDecision, detectAgent };
