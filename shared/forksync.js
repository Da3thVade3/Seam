// TwinDesk Fork Sync — keeps a personal fork (e.g. Da3thVade3/TwinDesk) synced on top of
// InukaAsith/TwinDesk while protecting custom fork features: detects overlapping files and
// conflicts before merging, runs the unit test suite, pushes to origin, and can apply JS/CSS
// updates locally or trigger GitHub Actions builds.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const UPSTREAM_REPO = 'InukaAsith/TwinDesk';
const UPSTREAM_URL = `https://github.com/${UPSTREAM_REPO}.git`;
const DEFAULT_FORK_REPO = 'Da3thVade3/Seam';

// Map of custom fork features -> files they own, used to warn before merging when upstream
// changes overlap with something already implemented in the fork.
const CUSTOM_FEATURES = [
  {
    id: 'adaptive-quality',
    name: 'Per-screen auto-adaptive stream quality',
    files: [
      'shared/adaptive-quality.js',
      'shared/test/adaptive-quality.js',
      'windows/pcscreen.js',
      'windows/sender.js',
      'windows/sender-renderer.js',
      'windows/settings.js',
      'windows/ui-share.js',
      'windows-helper/src/AppWindows.cs',
      'windows-helper/src/Program.cs',
    ],
  },
  {
    id: 'spen-controls',
    name: 'Samsung S-Pen fixes, palm lock & viewer toolbar',
    files: [
      'android/app/src/main/assets/web/viewer.js',
      'android/app/src/main/java/com/twindesk/android/Web.kt',
      'android/app/src/main/java/com/twindesk/android/ViewerActivity.kt',
      'android/app/src/main/java/com/twindesk/android/MainActivity.kt',
    ],
  },
  {
    id: 'magisk-root',
    name: '1-tap Magisk root (su) elevation',
    files: [
      'android/app/src/shizuku/java/com/twindesk/android/Elevate.kt',
      'android/app/src/noshizuku/java/com/twindesk/android/Elevate.kt',
    ],
  },
  {
    id: 'material3-ui',
    name: 'Material 3 Expressive theme, unified accented icons & Glass removal',
    files: [
      'shared/ui-material3.css',
      'shared/look.js',
      'shared/look-early.js',
      'shared/ui-look.js',
      'windows/app.html',
      'windows/mesh/app.html',
      'android/app/src/main/java/com/twindesk/android/Ui.kt',
    ],
  },
  {
    id: 'sidebar-groups',
    name: 'Labeled sidebar groups & clean Settings ordering',
    files: [
      'windows/app.js',
      'windows/mesh/app.js',
      'shared/sidebar-model.js',
    ],
  },
  {
    id: 'phone-unlock-fix',
    name: 'Login & UAC + Phone unlock visibility fix',
    files: [
      'shared/ui-fullkvm.js',
      'windows/fullkvm/service/Service.cs',
      'android/app/src/main/java/com/twindesk/android/Unlock.kt',
    ],
  },
  {
    id: 'photos-hub-drag',
    name: 'Multi-phone Hub policy handshake & native Photos drag-out',
    files: [
      'shared/phonehub-link.js',
      'shared/phonehub.js',
      'shared/ui-media.js',
      'android/app/src/main/java/com/twindesk/android/Hub.kt',
    ],
  },
  {
    id: 'fork-sync',
    name: 'In-app Upstream Fork Sync & Updater',
    files: [
      'shared/forksync.js',
      'shared/test/forksync.js',
      'shared/ui-updater-modal.js',
      'windows/ui-about.js',
      'windows/ipc.js',
      'windows/mesh/ipc.js',
      'windows/preload-app.js',
      'windows/mesh/preload-app.js',
      'android/app/src/main/java/com/twindesk/android/Updates.kt',
    ],
  },
  {
    id: 'connectivity-reliability',
    name: 'Always-on QR pairing, Mesh durable auto-reconnect & Android-to-Android discovery',
    files: [
      'shared/ui-qrpair.js',
      'windows/mesh/main.js',
      'windows/mesh/server.js',
      'windows/mesh/hostpair.js',
      'windows/mesh/phones.js',
      'android/app/src/main/java/com/twindesk/android/Core.kt',
      'android/app/src/main/java/com/twindesk/android/Peer.kt',
      'android/app/src/main/java/com/twindesk/android/PeerUi.kt',
      'android/app/src/gms/java/com/twindesk/android/QrScan.kt',
    ],
  },
];

const CORE_TESTS = [
  'shared/test/look-still.js',
  'shared/test/adaptive-quality.js',
  'shared/test/sidebar-model.js',
  'shared/test/androidfull.js',
  'shared/test/viewer-zoom-detail.js',
  'shared/test/forksync.js',
];

function runCmd(bin, args, opts = {}) {
  return new Promise((resolve) => {
    execFile(bin, args, {
      cwd: opts.cwd,
      env: opts.env || process.env,
      timeout: opts.timeout || 60000,
      windowsHide: true,
      maxBuffer: 8 * 1024 * 1024,
    }, (err, stdout, stderr) => {
      resolve({
        ok: !err,
        code: err ? (typeof err.code === 'number' ? err.code : -1) : 0,
        out: String(stdout || '').trim(),
        err: String(stderr || '').trim(),
      });
    });
  });
}

const git = (repo, args, timeout = 60000) => runCmd('git', ['-C', repo, ...args], { timeout });

function findRepo(preferred) {
  const candidates = [
    preferred,
    process.env.TWINDESK_FORK_REPO,
    path.join(os.homedir(), '.gemini', 'antigravity', 'scratch', 'twindesk'),
    path.join(__dirname, '..'),
  ].filter(Boolean);
  for (const dir of candidates) {
    try {
      if (fs.existsSync(path.join(dir, '.git')) && fs.existsSync(path.join(dir, 'windows', 'package.json'))) {
        return dir;
      }
    } catch (_) { /* skip */ }
  }
  return null;
}

function parseRepoSlug(remoteUrl) {
  const m = /github\.com[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?$/i.exec(String(remoteUrl || '').trim());
  return m ? m[1] : DEFAULT_FORK_REPO;
}

function classifyOverlaps(upstreamFiles, forkFiles) {
  const forkSet = new Set(forkFiles);
  const overlapFiles = upstreamFiles.filter((f) => forkSet.has(f));
  const byFeature = new Map();
  const unmapped = [];
  for (const file of overlapFiles) {
    let matched = false;
    for (const feat of CUSTOM_FEATURES) {
      if (feat.files.includes(file)) {
        if (!byFeature.has(feat.id)) byFeature.set(feat.id, { id: feat.id, name: feat.name, files: [] });
        byFeature.get(feat.id).files.push(file);
        matched = true;
      }
    }
    if (!matched) unmapped.push(file);
  }
  if (unmapped.length) {
    byFeature.set('other', { id: 'other', name: 'Other fork customizations', files: unmapped });
  }
  return {
    files: overlapFiles,
    features: [...byFeature.values()],
  };
}

function isNativeFile(file) {
  return /^(windows-helper\/|windows\/fullkvm\/(service|unlock)\/|native\/|android\/|android-tv\/|ios\/|ios-control\/)/.test(file);
}

function buildReviewPrompt({ forkRepo, latestTag, commits, overlaps, conflicts }) {
  const lines = [
    `There is an upstream TwinDesk update (${latestTag || 'upstream/main'}) with ${commits.length} new commit(s) that overlap with my custom fork features in ${forkRepo}.`,
    'Please inspect the upstream diff vs my fork implementation for each overlapping feature, determine which implementation is better (mine or theirs — or combine the best parts of both), merge cleanly, run tests, and push to my fork:',
    '',
    'Upstream commits:',
    ...commits.slice(0, 15).map((c) => `- ${c.sha} ${c.subject}`),
  ];
  if (overlaps.features.length) {
    lines.push('', 'Overlapping custom features:');
    for (const f of overlaps.features) {
      lines.push(`- ${f.name}: ${f.files.join(', ')}`);
    }
  }
  if (conflicts.length) {
    lines.push('', `Direct git merge conflicts: ${conflicts.join(', ')}`);
  }
  return lines.join('\n');
}

function readVersion(repo) {
  try {
    return JSON.parse(fs.readFileSync(path.join(repo, 'windows', 'package.json'), 'utf8')).version || '';
  } catch (_) {
    return '';
  }
}

async function ensureUpstream(repo) {
  const r = await git(repo, ['remote', 'get-url', 'upstream']);
  if (!r.ok) {
    await git(repo, ['remote', 'add', 'upstream', UPSTREAM_URL]);
  }
}

async function check({ repo: preferred, fetch = true } = {}) {
  const repo = findRepo(preferred);
  if (!repo) {
    return {
      ok: false,
      error: 'Local Seam fork repository not found. Set its path or clone Da3thVade3/Seam.',
    };
  }
  await ensureUpstream(repo);
  const originUrl = (await git(repo, ['remote', 'get-url', 'origin'])).out;
  const forkRepo = parseRepoSlug(originUrl);
  const branch = (await git(repo, ['rev-parse', '--abbrev-ref', 'HEAD'])).out || 'main';
  const dirtyOut = (await git(repo, ['status', '--porcelain'])).out;
  const dirty = dirtyOut.length > 0;

  if (fetch) {
    const f = await git(repo, ['fetch', 'upstream', '--tags'], 60000);
    if (!f.ok) {
      return { ok: false, repo, forkRepo, branch, error: f.err || 'Could not fetch upstream' };
    }
  }

  const headSha = (await git(repo, ['rev-parse', '--short', 'HEAD'])).out;
  const upSha = (await git(repo, ['rev-parse', '--short', 'upstream/main'])).out;
  const base = (await git(repo, ['merge-base', 'HEAD', 'upstream/main'])).out;

  const logRes = await git(repo, ['log', 'HEAD..upstream/main', '--format=%h%x1f%cs%x1f%s']);
  const commits = logRes.out
    ? logRes.out.split(/\r?\n/).filter(Boolean).map((line) => {
      const [sha, date, subject] = line.split('\x1f');
      return { sha, date, subject };
    })
    : [];

  const aheadRes = await git(repo, ['rev-list', '--count', 'upstream/main..HEAD']);
  const ahead = Number(aheadRes.out) || 0;

  const upFilesRes = base ? await git(repo, ['diff', '--name-only', `${base}..upstream/main`]) : { out: '' };
  const forkFilesRes = base ? await git(repo, ['diff', '--name-only', `${base}..HEAD`]) : { out: '' };
  const upstreamFiles = upFilesRes.out ? upFilesRes.out.split(/\r?\n/).filter(Boolean) : [];
  const forkFiles = forkFilesRes.out ? forkFilesRes.out.split(/\r?\n/).filter(Boolean) : [];

  const overlaps = classifyOverlaps(upstreamFiles, forkFiles);
  const nativeChanged = upstreamFiles.some(isNativeFile);
  const androidChanged = upstreamFiles.some((f) => /^android\//.test(f));

  // Non-destructive conflict preview (git merge-tree --write-tree, git >= 2.38).
  let conflicts = [];
  let hasConflicts = false;
  if (commits.length > 0) {
    const mt = await git(repo, ['merge-tree', '--write-tree', '--name-only', 'HEAD', 'upstream/main']);
    if (!mt.ok && mt.code === 1) {
      hasConflicts = true;
      conflicts = mt.out.split(/\r?\n/).slice(1).map((s) => s.trim()).filter((s) => s && !s.startsWith('CONFLICT'));
    }
  }

  const tagRes = await git(repo, ['describe', '--tags', '--abbrev=0', 'upstream/main']);
  const latestTag = tagRes.ok ? tagRes.out : '';
  const currentVersion = readVersion(repo);
  let upstreamVersion = currentVersion;
  const upPkg = await git(repo, ['show', 'upstream/main:windows/package.json']);
  if (upPkg.ok) {
    try { upstreamVersion = JSON.parse(upPkg.out).version || upstreamVersion; } catch (_) { /* ignore */ }
  }

  const needsReview = commits.length > 0 && (overlaps.files.length > 0 || hasConflicts);
  const reviewPrompt = needsReview ? buildReviewPrompt({ forkRepo, latestTag, commits, overlaps, conflicts }) : '';

  return {
    ok: true,
    repo,
    forkRepo,
    upstreamRepo: UPSTREAM_REPO,
    branch,
    dirty,
    headSha,
    upSha,
    currentVersion,
    upstreamVersion,
    latestTag,
    behind: commits.length,
    ahead,
    commits,
    upstreamFiles,
    overlaps,
    hasConflicts,
    conflicts,
    needsReview,
    nativeChanged,
    androidChanged,
    reviewPrompt,
    checkedAt: Date.now(),
  };
}

async function runTests(repo) {
  const results = [];
  const nodeBin = process.versions && process.versions.electron ? process.execPath : 'node';
  const env = process.versions && process.versions.electron
    ? { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
    : process.env;

  for (const rel of CORE_TESTS) {
    const full = path.join(repo, rel);
    if (!fs.existsSync(full)) continue;
    const r = await runCmd(nodeBin, [full], { cwd: repo, env, timeout: 30000 });
    results.push({ test: rel, ok: r.ok, out: r.out, err: r.err });
    if (!r.ok) return { ok: false, results };
  }
  return { ok: true, results };
}

async function sync({ repo: preferred, strategy = 'safe', push = true, fetch = true } = {}) {
  const info = await check({ repo: preferred, fetch });
  if (!info.ok) return info;
  if (info.dirty) {
    return { ...info, ok: false, status: 'dirty', error: 'Your local fork has uncommitted changes. Commit or stash them before syncing.' };
  }
  if (info.behind === 0) {
    return { ...info, ok: true, status: 'up_to_date' };
  }
  if (strategy === 'safe' && info.needsReview) {
    return { ...info, ok: false, status: 'review_needed' };
  }

  const preHead = (await git(info.repo, ['rev-parse', 'HEAD'])).out;
  const mergeArgs = ['merge', '--no-edit'];
  if (strategy === 'keep-mine') mergeArgs.push('-X', 'ours');
  else if (strategy === 'take-theirs') mergeArgs.push('-X', 'theirs');
  mergeArgs.push('upstream/main', '-m', `Merge upstream ${info.latestTag || 'main'} into fork`);

  const m = await git(info.repo, mergeArgs, 60000);
  if (!m.ok) {
    await git(info.repo, ['merge', '--abort']);
    return {
      ...info,
      ok: false,
      status: 'conflict',
      error: m.err || m.out || 'Merge conflict — aborted cleanly so your fork is untouched.',
    };
  }

  const tests = await runTests(info.repo);
  if (!tests.ok) {
    await git(info.repo, ['reset', '--hard', preHead]);
    const failed = tests.results.find((r) => !r.ok);
    return {
      ...info,
      ok: false,
      status: 'test_failed',
      tests: tests.results,
      error: `Unit test failed (${failed ? failed.test : 'unknown'}) — rolled back cleanly: ${failed ? (failed.err || failed.out) : ''}`,
    };
  }

  let pushed = false;
  let pushError = '';
  if (push) {
    const p = await git(info.repo, ['push', 'origin', info.branch], 60000);
    pushed = p.ok;
    if (!p.ok) pushError = p.err || 'Push failed';
  }

  const after = await check({ repo: info.repo, fetch: false });
  return {
    ...after,
    ok: true,
    status: 'synced',
    mergedCommits: info.commits.length,
    mergedTag: info.latestTag,
    nativeChanged: info.nativeChanged,
    androidChanged: info.androidChanged,
    tests: tests.results,
    pushed,
    pushError,
  };
}

// Hot-patch JS/CSS/HTML files from the local fork repo into the installed Windows app (elevates via UAC).
async function applyLocal({ repo: preferred, installDir } = {}) {
  if (process.platform !== 'win32') return { ok: false, error: 'Local hot-patch is for Windows installs only.' };
  const repo = findRepo(preferred);
  if (!repo) return { ok: false, error: 'Local fork repository not found.' };
  const appRoot = installDir || path.join(path.dirname(process.execPath), 'resources', 'app');
  if (!fs.existsSync(path.join(appRoot, 'windows', 'main.js'))) {
    return { ok: false, error: `Installed app folder not found at ${appRoot}` };
  }
  const exePath = process.execPath;
  const scriptPath = path.join(os.tmpdir(), `twindesk-fork-patch-${Date.now()}.ps1`);
  const ps = [
    "$ErrorActionPreference = 'Stop'",
    "$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)",
    "if (-not $isAdmin) { Start-Process -FilePath 'powershell.exe' -Verb RunAs -ArgumentList \"-NoProfile -ExecutionPolicy Bypass -File `\"$PSCommandPath`\"\"; exit 0 }",
    `Get-Process -Name '${path.basename(exePath, '.exe').replace(/'/g, "''")}' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue`,
    "Start-Sleep -Milliseconds 800",
    `$src = '${repo.replace(/'/g, "''")}'`,
    `$dst = '${appRoot.replace(/'/g, "''")}'`,
    "foreach ($sub in @('shared', 'windows')) {",
    "  $fromDir = Join-Path $src $sub",
    "  $toDir = Join-Path $dst $sub",
    "  Get-ChildItem -Path $fromDir -Recurse -File | Where-Object { $_.Extension -in @('.js','.css','.html','.json') -and $_.FullName -notmatch '\\\\(node_modules|installer|test|dist)\\\\' } | ForEach-Object {",
    "    $rel = $_.FullName.Substring($fromDir.Length + 1)",
    "    $target = Join-Path $toDir $rel",
    "    $parent = Split-Path -Parent $target",
    "    if (-not (Test-Path $parent)) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }",
    "    Copy-Item -LiteralPath $_.FullName -Destination $target -Force",
    "  }",
    "}",
    "$srcPkg = Join-Path $src 'windows\\package.json'; $dstPkg = Join-Path $dst 'package.json'",
    "if ((Test-Path $srcPkg) -and (Test-Path $dstPkg)) { $sp = Get-Content $srcPkg -Raw | ConvertFrom-Json; $p = Get-Content $dstPkg -Raw | ConvertFrom-Json; if ($sp.version) { $p.version = $sp.version }; if ($sp.displayVersion) { $p | Add-Member -NotePropertyName displayVersion -NotePropertyValue $sp.displayVersion -Force }; [System.IO.File]::WriteAllText($dstPkg, ($p | ConvertTo-Json -Depth 10), (New-Object System.Text.UTF8Encoding($false))) }",
    `Start-Process -FilePath 'explorer.exe' -ArgumentList '${exePath.replace(/'/g, "''")}'`,
  ].join('\r\n');
  fs.writeFileSync(scriptPath, ps, 'utf8');
  execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath], { windowsHide: true }, () => {});
  return { ok: true, status: 'patching', scriptPath };
}

async function triggerBuild({ repo: preferred, target = 'windows' } = {}) {
  const repo = findRepo(preferred);
  if (!repo) return { ok: false, error: 'Local fork repository not found.' };
  const originUrl = (await git(repo, ['remote', 'get-url', 'origin'])).out;
  const forkRepo = parseRepoSlug(originUrl);
  const ver = readVersion(repo) || 'latest';
  const tag = `v${ver}-fullkvm`;
  const started = [];

  if (target === 'windows' || target === 'both') {
    const r = await runCmd('gh', ['workflow', 'run', 'release-windows.yml', '-R', forkRepo, '-f', `tag=${tag}`, '-f', 'edition=full-kvm', '-f', 'ref=main'], { cwd: repo, timeout: 30000 });
    if (!r.ok) return { ok: false, error: r.err || 'Could not start Windows build (is gh CLI signed in?)' };
    started.push('Windows Pro installer');
  }
  if (target === 'android' || target === 'both') {
    const r = await runCmd('gh', ['workflow', 'run', 'build-android.yml', '-R', forkRepo, '-f', `tag=${tag}`, '-f', 'ref=main'], { cwd: repo, timeout: 30000 });
    if (!r.ok) return { ok: false, error: r.err || 'Could not start Android build (is gh CLI signed in?)' };
    started.push('Android APK');
  }
  return {
    ok: true,
    forkRepo,
    tag,
    started,
    actionsUrl: `https://github.com/${forkRepo}/actions`,
  };
}

function findAdb() {
  const candidates = [
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk', 'platform-tools', 'adb.exe'),
    path.join(path.dirname(process.execPath), 'resources', 'app', 'windows', 'vendor', 'adb', 'adb.exe'),
    path.join(os.homedir(), 'AppData', 'Local', 'Android', 'Sdk', 'platform-tools', 'adb.exe'),
  ].filter(Boolean);
  for (const p of candidates) {
    try { if (fs.existsSync(p)) return p; } catch (_) { /* skip */ }
  }
  return 'adb';
}

// Update all connected Android devices IN PLACE (`adb install -r`) from the fork's latest release
// APK (never uninstalls, so pairings, permissions, and settings stay intact).
async function updateAndroidDevices({ repo: preferred, apkPath } = {}) {
  const repo = findRepo(preferred);
  if (!repo) return { ok: false, error: 'Local fork repository not found.' };
  const originUrl = (await git(repo, ['remote', 'get-url', 'origin'])).out;
  const forkRepo = parseRepoSlug(originUrl);
  const adb = findAdb();

  const devRes = await runCmd(adb, ['devices', '-l'], { timeout: 15000 });
  if (!devRes.ok) return { ok: false, error: devRes.err || 'ADB is not available.' };

  // Deduplicate physical devices (e.g. same phone connected via both :5555 and wireless TLS).
  const rawIds = devRes.out.split(/\r?\n/).slice(1)
    .map((l) => l.trim().split(/\s+/))
    .filter((p) => p.length >= 2 && p[1] === 'device')
    .map((p) => ({ id: p[0], model: (p.find((x) => x.startsWith('model:')) || '').slice(6) }));
  if (!rawIds.length) {
    return { ok: false, error: 'No Android devices connected over ADB. Connect via USB or Wireless Debugging first.' };
  }

  const seenSerial = new Set();
  const devices = [];
  for (const d of rawIds) {
    const sn = (await runCmd(adb, ['-s', d.id, 'shell', 'getprop', 'ro.serialno'], { timeout: 10000 })).out || d.id;
    if (seenSerial.has(sn)) continue;
    seenSerial.add(sn);
    devices.push({ id: d.id, serial: sn, model: d.model || d.id });
  }

  let apk = apkPath && fs.existsSync(apkPath) ? apkPath : '';
  if (!apk) {
    const dlDir = path.join(os.homedir(), 'Downloads', 'Seam');
    fs.mkdirSync(dlDir, { recursive: true });
    const ver = readVersion(repo);
    const wantTag = ver ? `v${ver}-fullkvm` : '';
    const tryTags = [wantTag, ver ? `v${ver}` : '', ''].filter((x, i, a) => a.indexOf(x) === i);
    for (const tag of tryTags) {
      const args = ['release', 'download', ...(tag ? [tag] : []), '-R', forkRepo, '-p', 'Seam-*-full.apk', '-D', dlDir, '--clobber'];
      const dl = await runCmd('gh', args, { cwd: repo, timeout: 120000 });
      if (dl.ok) break;
    }
    const found = fs.readdirSync(dlDir)
      .filter((f) => /^(?:Seam|TwinDesk)-.*-full\.apk$/i.test(f))
      .map((f) => ({ f: path.join(dlDir, f), mt: fs.statSync(path.join(dlDir, f)).mtimeMs }))
      .sort((a, b) => b.mt - a.mt);
    if (found.length) apk = found[0].f;
  }
  if (!apk) return { ok: false, error: 'No signed Seam-*-full.apk found. Click Build Android first.' };

  const results = [];
  for (const d of devices) {
    const r = await runCmd(adb, ['-s', d.id, 'install', '-r', apk], { timeout: 120000 });
    const out = `${r.out}\n${r.err}`.trim();
    const mismatch = /INSTALL_FAILED_UPDATE_INCOMPATIBLE/i.test(out);
    results.push({
      device: d.model,
      id: d.id,
      ok: r.ok && /Success/i.test(out),
      mismatch,
      detail: mismatch ? 'Different signing key on device (needs one-time clean install to switch to permanent key)' : (out.split(/\r?\n/).pop() || (r.ok ? 'Installed' : 'Failed')),
    });
  }
  const allOk = results.every((x) => x.ok);
  return {
    ok: allOk,
    status: allOk ? 'phones_updated' : 'phones_partial',
    apk: path.basename(apk),
    devices: results,
    error: allOk ? '' : results.filter((x) => !x.ok).map((x) => `${x.device}: ${x.detail}`).join('; '),
  };
}

module.exports = {
  UPSTREAM_REPO,
  CUSTOM_FEATURES,
  findRepo,
  findAdb,
  classifyOverlaps,
  isNativeFile,
  buildReviewPrompt,
  check,
  sync,
  applyLocal,
  triggerBuild,
  updateAndroidDevices,
};
