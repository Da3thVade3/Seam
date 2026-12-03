// TwinDesk (TabDeck fork) — GPL-3.0, see LICENSE.
// Per-screen auto-adaptive quality classifier: inspects the topmost visible app on the
// streamed monitor (plus active stylus/S-Pen writing) to pick between:
//   - drawing:  maintain-framerate, motion hint, snappy high FPS for OneNote/Krita/S-Pen
//   - media:    maintain-resolution, detail hint, boosted bitrate for Netflix/YouTube/VLC
//   - balanced: the user's configured baseline quality and frame rate
'use strict';

const MEDIA_KEYWORDS = [
  'netflix', 'youtube', 'prime video', 'disney+', 'hotstar', 'twitch',
  'crunchyroll', 'vlc', 'mpv', 'plex', 'jellyfin', 'hulu', 'max —',
  'stremio', 'potplayer', 'media player', 'kodi', 'apple tv',
];

const DRAWING_KEYWORDS = [
  'onenote', 'whiteboard', 'krita', 'photoshop', 'clipstudio', 'clip studio',
  'mspaint', 'paint.net', 'gimp', 'inkscape', 'blender', 'figma',
  'excalidraw', 'xournal', 'goodnotes', 'sketchbook', 'affinity',
  'illustrator', 'obsidian', 'draw.io', 'miro', 'freeform', 'journal',
];

function prettyName(keyword, fallback) {
  if (!keyword) return fallback || '';
  return keyword.replace(/\b\w/g, (c) => c.toUpperCase());
}

// Classify the streamed monitor into a live WebRTC encoding profile.
// opts: { proc, title, penActive, baseMbps, baseFps }
function classify({ proc = '', title = '', penActive = false, baseMbps = 30, baseFps = 60 } = {}) {
  const p = String(proc || '').toLowerCase();
  const t = String(title || '').toLowerCase();
  const combined = `${p} ${t}`.trim();
  const mbps = Math.max(5, Math.min(80, Number(baseMbps) || 30));
  const fps = Math.max(30, Math.min(120, Number(baseFps) || 60));

  const drawMatch = DRAWING_KEYWORDS.find((k) => combined.includes(k));
  if (penActive || drawMatch) {
    const label = penActive ? 'S-Pen' : prettyName(drawMatch, 'Drawing');
    return {
      mode: 'drawing',
      label,
      mbps: Math.min(mbps, 35),
      fps: Math.max(fps, 60),
      preference: 'maintain-framerate',
      contentHint: 'motion',
    };
  }

  const mediaMatch = MEDIA_KEYWORDS.find((k) => combined.includes(k));
  if (mediaMatch) {
    return {
      mode: 'media',
      label: prettyName(mediaMatch, 'Media'),
      mbps: Math.min(80, Math.round(mbps * 1.45 * 10) / 10),
      fps: Math.min(fps, 60),
      preference: 'maintain-resolution',
      contentHint: 'detail',
    };
  }

  const cleanProc = p.replace(/\.exe$/i, '');
  return {
    mode: 'balanced',
    label: cleanProc || 'Desktop',
    mbps,
    fps,
    preference: 'maintain-framerate',
    contentHint: 'motion',
  };
}

module.exports = { MEDIA_KEYWORDS, DRAWING_KEYWORDS, classify };
