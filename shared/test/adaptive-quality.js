// TwinDesk (TabDeck fork) — GPL-3.0, see LICENSE.
'use strict';
const assert = require('assert');
const Adaptive = require('../adaptive-quality.js');

// 1. Drawing app detection -> high FPS, maintain-framerate, motion hint
const draw = Adaptive.classify({ proc: 'ONENOTE.EXE', title: 'Lecture Notes - OneNote', baseMbps: 30, baseFps: 60 });
assert.strictEqual(draw.mode, 'drawing');
assert.strictEqual(draw.preference, 'maintain-framerate');
assert.strictEqual(draw.contentHint, 'motion');
assert.strictEqual(draw.fps, 60);

// 2. Active S-Pen overrides even a media window -> drawing priority
const pen = Adaptive.classify({ proc: 'chrome.exe', title: 'YouTube - Music Video', penActive: true, baseMbps: 50, baseFps: 60 });
assert.strictEqual(pen.mode, 'drawing');
assert.strictEqual(pen.label, 'S-Pen');
assert.strictEqual(pen.mbps, 35);

// 3. Media app detection -> maintain-resolution, detail hint, boosted bitrate
const media = Adaptive.classify({ proc: 'chrome.exe', title: 'Netflix - Episode 1', baseMbps: 30, baseFps: 60 });
assert.strictEqual(media.mode, 'media');
assert.strictEqual(media.preference, 'maintain-resolution');
assert.strictEqual(media.contentHint, 'detail');
assert.strictEqual(media.mbps, 43.5);

// 4. Bitrate cap at 80 Mbps
const mediaCap = Adaptive.classify({ proc: 'vlc.exe', title: 'Movie.mkv - VLC media player', baseMbps: 80, baseFps: 120 });
assert.strictEqual(mediaCap.mbps, 80);
assert.strictEqual(mediaCap.fps, 60);

// 5. Normal desktop/coding -> balanced baseline
const bal = Adaptive.classify({ proc: 'Code.exe', title: 'main.js - Visual Studio Code', baseMbps: 20, baseFps: 60 });
assert.strictEqual(bal.mode, 'balanced');
assert.strictEqual(bal.mbps, 20);
assert.strictEqual(bal.fps, 60);

console.log('adaptive-quality tests passed');
