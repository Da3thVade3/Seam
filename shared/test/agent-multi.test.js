'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { normalizePayload, formatDecision } = require('../agent-hook.js');
const { summarizeTool, needsApproval } = require('../agent-bridge.js');
const { AGENTS, listAgents, setAgentHook } = require('../agent-setup.js');

test('normalizes Claude Code, Cursor, Gemini CLI, Windsurf, Copilot, and Codex payloads', () => {
  const claude = normalizePayload({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'git push origin main', description: 'Push branch' }, cwd: 'C:\\proj' }, 'claude');
  assert.equal(claude.agent, 'claude');
  assert.equal(claude.agentLabel, 'Claude Code');
  assert.equal(claude.hookEventName, 'PreToolUse');
  assert.equal(needsApproval(claude.toolCall, 'elevated', claude), true);
  assert.equal(summarizeTool(claude.toolCall).summary, 'Push branch');

  const cursor = normalizePayload({ hook_event_name: 'beforeShellExecution', command: 'rm -rf dist', cwd: 'C:\\proj' }, 'cursor');
  assert.equal(cursor.agent, 'cursor');
  assert.equal(cursor.hookEventName, 'PreToolUse');
  assert.equal(needsApproval(cursor.toolCall, 'elevated', cursor), true);

  const windsurf = normalizePayload({ agent_action_name: 'pre_run_command', tool_info: { command_line: 'git reset --hard', cwd: 'C:\\proj' } });
  assert.equal(windsurf.agent, 'windsurf');
  assert.equal(windsurf.hookEventName, 'PreToolUse');
  assert.equal(needsApproval(windsurf.toolCall, 'elevated', windsurf), true);

  const gemini = normalizePayload({ hook_event_name: 'BeforeTool', tool_name: 'run_shell_command', tool_input: { command: 'del foo.txt' }, cwd: 'C:\\proj' });
  assert.equal(gemini.agent, 'gemini');
  assert.equal(gemini.hookEventName, 'PreToolUse');
  assert.equal(needsApproval(gemini.toolCall, 'elevated', gemini), true);

  const copilot = normalizePayload({ hookEventName: 'preToolUse', toolName: 'Edit', toolArgs: JSON.stringify({ file_path: 'C:\\other\\file.js' }), cwd: 'C:\\proj' });
  assert.equal(copilot.agent, 'copilot');
  assert.equal(copilot.hookEventName, 'PreToolUse');
  assert.equal(needsApproval(copilot.toolCall, 'elevated', copilot), true);

  const codex = normalizePayload({ type: 'agent-turn-complete', 'input-messages': ['Fix tests'], cwd: 'C:\\proj' });
  assert.equal(codex.agent, 'codex');
  assert.equal(codex.hookEventName, 'Stop');
  assert.equal(codex.lastUserInput, 'Fix tests');
});

test('formats approval decisions per agent schema', () => {
  const claudeOut = formatDecision('claude', { decision: 'allow', reason: 'Approved from S24' });
  assert.equal(claudeOut.code, 0);
  assert.equal(JSON.parse(claudeOut.stdout).hookSpecificOutput.permissionDecision, 'allow');

  const cursorOut = formatDecision('cursor', { decision: 'deny', reason: 'Denied' });
  assert.equal(JSON.parse(cursorOut.stdout).permission, 'deny');

  const copilotOut = formatDecision('copilot', { decision: 'allow' });
  assert.equal(JSON.parse(copilotOut.stdout).permissionDecision, 'allow');

  const wsDeny = formatDecision('windsurf', { decision: 'deny', reason: 'Blocked' });
  assert.equal(wsDeny.code, 2);
  assert.match(wsDeny.stderr, /Blocked/);
  assert.equal(formatDecision('windsurf', { decision: 'allow' }).code, 0);
});

test('setAgentHook cleanly installs and removes hooks for all 7 agents without clobbering existing config', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'seam-agents-'));
  const hookPath = path.join(tmp, 'agent-hook.js');
  try {
    // Seed an existing Claude setting to verify non-destructive merge
    fs.mkdirSync(path.join(tmp, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(tmp, '.claude', 'settings.json'), JSON.stringify({ theme: 'dark' }), 'utf8');

    for (const a of AGENTS) {
      const r1 = setAgentHook(a.id, true, { home: tmp, hookPath });
      assert.equal(r1.ok, true, a.id);
      assert.equal(listAgents({ home: tmp, hookPath }).find((x) => x.id === a.id).connected, true, `${a.id} connected`);

      const r2 = setAgentHook(a.id, false, { home: tmp, hookPath });
      assert.equal(r2.ok, true, a.id);
      assert.equal(listAgents({ home: tmp, hookPath }).find((x) => x.id === a.id).connected, false, `${a.id} disconnected`);
    }

    const claudeAfter = JSON.parse(fs.readFileSync(path.join(tmp, '.claude', 'settings.json'), 'utf8'));
    assert.equal(claudeAfter.theme, 'dark');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
