// Tests for shared/forksync.js: overlap classification, native detection, safe review pause,
// clean upstream merge, and keep-mine resolution on a temporary git repo.
// Run: node shared/test/forksync.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const ForkSync = require('../forksync.js');

const runGit = (cwd, args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

// 1. Unit tests for overlap classification and native detection.
{
  const ov = ForkSync.classifyOverlaps(
    ['shared/ui-fullkvm.js', 'README.md', 'shared/androidfull.js'],
    ['shared/ui-fullkvm.js', 'shared/ui-material3.css'],
  );
  assert.deepStrictEqual(ov.files, ['shared/ui-fullkvm.js']);
  assert.strictEqual(ov.features.length, 1);
  assert.strictEqual(ov.features[0].id, 'phone-unlock-fix');

  assert.strictEqual(ForkSync.isNativeFile('windows-helper/src/AppWindows.cs'), true);
  assert.strictEqual(ForkSync.isNativeFile('android/app/src/main/java/com/twindesk/android/Web.kt'), true);
  assert.strictEqual(ForkSync.isNativeFile('shared/ui-fullkvm.js'), false);
}

// 2. End-to-end git merge test using an in-repo upstream/main ref (no subprocess transport needed).
(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-forksync-'));
  const fork = path.join(tmp, 'fork');
  fs.mkdirSync(path.join(fork, 'windows'), { recursive: true });
  fs.mkdirSync(path.join(fork, 'shared'), { recursive: true });

  runGit(fork, ['init', '-b', 'main']);
  runGit(fork, ['config', 'user.email', 'test@example.com']);
  runGit(fork, ['config', 'user.name', 'Test']);
  runGit(fork, ['remote', 'add', 'origin', 'https://github.com/Da3thVade3/TwinDesk.git']);
  runGit(fork, ['remote', 'add', 'upstream', 'https://github.com/InukaAsith/TwinDesk.git']);

  // Base commit (v3.3.2)
  fs.writeFileSync(path.join(fork, 'windows', 'package.json'), JSON.stringify({ version: '3.3.2' }));
  fs.writeFileSync(path.join(fork, 'shared', 'ui-fullkvm.js'), 'const mode = "computer";\n');
  fs.writeFileSync(path.join(fork, 'README.md'), 'hello\n');
  runGit(fork, ['add', '.']);
  runGit(fork, ['commit', '-m', 'init 3.3.2']);
  runGit(fork, ['tag', 'v3.3.2']);
  const baseSha = runGit(fork, ['rev-parse', 'HEAD']);

  // Create upstream branch with non-overlapping v3.3.3 commit
  runGit(fork, ['checkout', '-b', 'sim-upstream', baseSha]);
  fs.writeFileSync(path.join(fork, 'windows', 'package.json'), JSON.stringify({ version: '3.3.3' }));
  fs.writeFileSync(path.join(fork, 'README.md'), 'hello 3.3.3\n');
  runGit(fork, ['add', '.']);
  runGit(fork, ['commit', '-m', 'upstream 3.3.3']);
  runGit(fork, ['tag', 'v3.3.3']);
  runGit(fork, ['update-ref', 'refs/remotes/upstream/main', runGit(fork, ['rev-parse', 'HEAD'])]);

  // Back to main: add custom fork commit touching shared/ui-fullkvm.js
  runGit(fork, ['checkout', 'main']);
  fs.writeFileSync(path.join(fork, 'shared', 'ui-fullkvm.js'), 'const mode = "all";\n');
  runGit(fork, ['add', '.']);
  runGit(fork, ['commit', '-m', 'fork: fix fullkvm']);

  // Check detects 1 clean commit behind, zero overlap
  const st1 = await ForkSync.check({ repo: fork, fetch: false });
  assert.strictEqual(st1.ok, true);
  assert.strictEqual(st1.forkRepo, 'Da3thVade3/TwinDesk');
  assert.strictEqual(st1.behind, 1);
  assert.strictEqual(st1.needsReview, false);
  assert.strictEqual(st1.latestTag, 'v3.3.3');

  // Clean sync merges v3.3.3 and preserves our fork change
  const syn1 = await ForkSync.sync({ repo: fork, fetch: false, push: false });
  assert.strictEqual(syn1.ok, true);
  assert.strictEqual(syn1.status, 'synced');
  assert.strictEqual(fs.readFileSync(path.join(fork, 'shared', 'ui-fullkvm.js'), 'utf8').trim(), 'const mode = "all";');
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(fork, 'windows', 'package.json'), 'utf8')).version, '3.3.3');

  // Now upstream ALSO edits shared/ui-fullkvm.js -> safe sync MUST pause for review!
  runGit(fork, ['checkout', 'sim-upstream']);
  fs.writeFileSync(path.join(fork, 'shared', 'ui-fullkvm.js'), 'const mode = "upstream-new";\n');
  runGit(fork, ['add', '.']);
  runGit(fork, ['commit', '-m', 'upstream edits fullkvm']);
  runGit(fork, ['tag', 'v3.3.4']);
  runGit(fork, ['update-ref', 'refs/remotes/upstream/main', runGit(fork, ['rev-parse', 'HEAD'])]);
  runGit(fork, ['checkout', 'main']);

  const st2 = await ForkSync.check({ repo: fork, fetch: false });
  assert.strictEqual(st2.ok, true);
  assert.strictEqual(st2.needsReview, true);
  assert.strictEqual(st2.hasConflicts, true);
  assert.strictEqual(st2.overlaps.features[0].id, 'phone-unlock-fix');
  assert.ok(st2.reviewPrompt.includes('Login & UAC + Phone unlock visibility fix'));

  const synSafe = await ForkSync.sync({ repo: fork, strategy: 'safe', fetch: false, push: false });
  assert.strictEqual(synSafe.ok, false);
  assert.strictEqual(synSafe.status, 'review_needed');

  // Keep-mine strategy preserves our fork implementation while merging upstream
  const synMine = await ForkSync.sync({ repo: fork, strategy: 'keep-mine', fetch: false, push: false });
  assert.strictEqual(synMine.ok, true);
  assert.strictEqual(synMine.status, 'synced');
  assert.strictEqual(fs.readFileSync(path.join(fork, 'shared', 'ui-fullkvm.js'), 'utf8').trim(), 'const mode = "all";');

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('forksync: all passed');
})().catch((e) => { console.error(e); process.exit(1); });
