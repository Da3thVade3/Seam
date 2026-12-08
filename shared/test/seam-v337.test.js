'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const { AgentBridge, needsApproval, isSandboxBypass, summarizeTool } = require('../agent-bridge.js');

function invokeHttp(bridge, urlPath, token, body) {
  return new Promise((resolve) => {
    const req = new EventEmitter();
    req.method = 'POST';
    req.url = urlPath;
    req.headers = token ? { 'x-seam-token': token } : {};
    let status = 200;
    let out = '';
    const res = {
      writableEnded: false,
      writeHead(code) { status = code; },
      end(chunk) {
        if (chunk) out += String(chunk);
        this.writableEnded = true;
        let json = null;
        try { json = out ? JSON.parse(out) : null; } catch (_) {}
        resolve({ status, json });
      },
    };
    bridge._http(req, res);
    req.emit('data', Buffer.from(JSON.stringify(body), 'utf8'));
    req.emit('end');
  });
}

test('v3.3.7 AgentBridge tracks update_steps, update_focus, taskbar progress & tray fallback', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seam-agent-'));
  const sent = [];
  const mainCalls = [];
  const progCalls = [];
  let mainVisible = true;
  const fakeMain = {
    isDestroyed: () => false,
    isVisible: () => mainVisible,
    setTitle: (t) => mainCalls.push(['title', t]),
    setProgressBar: (v, opts) => mainCalls.push(['progress', v, opts]),
  };
  let progDestroyed = false;
  const fakeProg = {
    isDestroyed: () => progDestroyed,
    setTitle: (t) => progCalls.push(['title', t]),
    setProgressBar: (v, opts) => progCalls.push(['progress', v, opts]),
    destroy: () => { progDestroyed = true; progCalls.push(['destroy']); },
  };
  const bridge = new AgentBridge({
    dir,
    settings: { agent: { approveMode: 'elevated' } },
    broadcast: (m) => sent.push(m),
    hasPhone: () => true,
    getMainWin: () => fakeMain,
    createProgressWin: () => { progDestroyed = false; return fakeProg; },
    onChange: () => {},
  });

  try {
    // Rejects missing / wrong auth token
    const bad = await invokeHttp(bridge, '/event', 'wrong', { hookEventName: 'PreInvocation' });
    assert.equal(bad.status, 403);

    // update_steps updates checklist & Windows taskbar progress
    const r1 = await invokeHttp(bridge, '/event', bridge.token, {
      hookEventName: 'PreToolUse',
      lastUserInput: 'Build Agent Live',
      toolCall: {
        name: 'update_steps',
        args: {
          steps: [
            { title: 'Step 1', status: 'done' },
            { title: 'Step 2', status: 'in_progress' },
            { title: 'Step 3', status: 'pending' },
            { title: 'Step 4', status: 'pending' },
          ],
        },
      },
    });
    assert.equal(r1.status, 200);
    assert.equal(bridge.state.active, true);
    assert.equal(bridge.state.done, 1);
    assert.equal(bridge.state.total, 4);
    assert.equal(bridge.state.progress, 25);
    assert.equal(bridge.state.focus, 'Step 2');
    assert.ok(mainCalls.some((c) => c[0] === 'progress' && Math.abs(c[1] - 0.25) < 0.01 && c[2].mode === 'normal'));

    // Hide main window -> switches progress bar to minimized taskbar progWin for Mac Island & Dock
    mainVisible = false;
    bridge.syncTaskbar();
    assert.ok(progCalls.some((c) => c[0] === 'progress' && Math.abs(c[1] - 0.25) < 0.01));

    // Stop clears active state & taskbar progress
    const r2 = await invokeHttp(bridge, '/event', bridge.token, { hookEventName: 'Stop' });
    assert.equal(r2.status, 200);
    assert.equal(bridge.state.active, false);
    assert.equal(bridge.state.status, 'done');
    assert.ok(progDestroyed);
  } finally {
    bridge.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('v3.3.7 AgentBridge /approve waits for explicit phone Approve or Deny and routes BypassSandbox cleanly', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seam-agent-ask-'));
  const sent = [];
  const desktopNotifs = [];
  const bridge = new AgentBridge({
    dir,
    settings: { agent: { approveMode: 'elevated' } },
    broadcast: (m) => sent.push(m),
    hasPhone: () => true,
    getMainWin: () => null,
    notifyDesktop: (ask) => desktopNotifs.push(ask),
    onChange: () => {},
  });
  try {
    // In-workspace read_file never prompts; out-of-workspace read_file DOES prompt!
    const wsPayload = { workspacePaths: ['C:\\work\\proj'], artifactDirectoryPath: 'C:\\art' };
    assert.equal(needsApproval({ name: 'read_file', args: { Path: 'C:\\work\\proj\\a.js' } }, 'elevated', wsPayload), false);
    assert.equal(needsApproval({ name: 'read_file', args: { Path: 'C:\\Users\\Manan\\AppData\\Roaming\\Seam\\settings.json' } }, 'elevated', wsPayload), true);
    // BypassSandbox returns {} immediately (0ms laptop delay) & broadcasts agent.desktop_ask to phones
    assert.equal(isSandboxBypass({ name: 'run_command', args: { CommandLine: 'git push', BypassSandbox: true } }), true);
    const resBypass = await invokeHttp(bridge, '/approve', bridge.token, {
      hookEventName: 'PreToolUse',
      toolCall: { name: 'run_command', args: { CommandLine: 'git push origin main', BypassSandbox: true, toolSummary: 'Push Seam' } },
    });
    assert.equal(resBypass.status, 200);
    assert.deepEqual(resBypass.json, {});
    assert.ok(sent.some((m) => m.t === 'agent.desktop_ask' && m.summary === 'Push Seam'));
    // PostToolUse clears desktopAsk
    await invokeHttp(bridge, '/event', bridge.token, { hookEventName: 'PostToolUse', toolCall: { name: 'run_command' } });
    assert.equal(bridge.state.desktopAsk, null);

    // Destructive in-sandbox commands queue cleanly (FIFO) and notify both phone & desktop
    assert.equal(needsApproval({ name: 'run_command', args: { CommandLine: 'git reset --hard' } }, 'elevated'), true);
    assert.equal(summarizeTool({ name: 'run_command', args: { CommandLine: 'git push', toolSummary: 'Push branch' } }).summary, 'Push branch');

    const pAllow = invokeHttp(bridge, '/approve', bridge.token, {
      hookEventName: 'PreToolUse',
      toolCall: { name: 'run_command', args: { CommandLine: 'git reset --soft HEAD~1', toolSummary: 'Reset branch' } },
    });
    const pDeny = invokeHttp(bridge, '/approve', bridge.token, {
      hookEventName: 'PreToolUse',
      toolCall: { name: 'run_command', args: { CommandLine: 'rm -rf build' } },
    });
    const askMsg = sent.find((m) => m.t === 'agent.ask');
    assert.ok(askMsg && askMsg.id);
    assert.equal(desktopNotifs.length, 1);
    assert.equal(bridge.onReply({ id: askMsg.id, decision: 'allow' }, "Manan's S24"), true);
    const resAllow = await pAllow;
    assert.equal(resAllow.status, 200);
    assert.equal(resAllow.json.decision, 'allow');
    assert.match(resAllow.json.reason, /Manan's S24/);

    // Second queued approval should now be active
    const askMsg2 = [...sent].reverse().find((m) => m.t === 'agent.ask');
    assert.ok(askMsg2 && askMsg2.id && askMsg2.id !== askMsg.id);
    assert.equal(bridge.onReply({ id: askMsg2.id, decision: 'deny' }, "Manan's Tab S6 Lite"), true);
    const resDeny = await pDeny;
    assert.equal(resDeny.status, 200);
    assert.equal(resDeny.json.decision, 'deny');
  } finally {
    bridge.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('v3.3.7 Android Kotlin & Windows wiring integrity', () => {
  const agentKt = fs.readFileSync(path.join(ROOT, 'android/app/src/main/java/com/twindesk/android/AgentLive.kt'), 'utf8');
  const notifyKt = fs.readFileSync(path.join(ROOT, 'android/app/src/main/java/com/twindesk/android/Notify.kt'), 'utf8');
  const servicesKt = fs.readFileSync(path.join(ROOT, 'android/app/src/main/java/com/twindesk/android/Services.kt'), 'utf8');
  const coreKt = fs.readFileSync(path.join(ROOT, 'android/app/src/main/java/com/twindesk/android/Core.kt'), 'utf8');
  const mainKt = fs.readFileSync(path.join(ROOT, 'android/app/src/main/java/com/twindesk/android/MainActivity.kt'), 'utf8');
  const hookJs = fs.readFileSync(path.join(ROOT, 'shared/agent-hook.js'), 'utf8');
  const settingsJs = require('../../windows/settings.js');

  assert.match(agentKt, /"agent\.state"/);
  assert.match(agentKt, /"agent\.ask"/);
  assert.match(agentKt, /"agent\.reply"/);
  assert.match(agentKt, /fun approveWithBiometric\(/);
  assert.match(agentKt, /BiometricPrompt\.Builder/);
  assert.match(notifyKt, /fun agentProgress\(/);
  assert.match(notifyKt, /fun agentAsk\(/);
  assert.match(notifyKt, /setRequestPromotedOngoing\(true\)/);
  assert.match(notifyKt, /VISIBILITY_PRIVATE/);
  assert.doesNotMatch(notifyKt, /AGENT_ALLOW/);
  assert.doesNotMatch(servicesKt, /AGENT_ALLOW/);
  assert.match(servicesKt, /AGENT_DENY -> core\.agent\.reply\(arg, "deny"\)/);
  assert.match(coreKt, /val agent = AgentLive\(this\)/);
  assert.match(mainKt, /AgentLiveCard\(core, v\)/);
  assert.match(mainKt, /approveWithBiometric\(/);
  assert.match(hookJs, /typeof obj\.decision === 'string'/);
  assert.equal(settingsJs.normalize({}).agent.approveMode, 'elevated');
  assert.equal(settingsJs.normalize({ agent: { approveMode: 'all' } }).agent.approveMode, 'all');
  assert.equal(settingsJs.normalize({ agent: { approveMode: 'bogus' } }).agent.approveMode, 'elevated');
});
