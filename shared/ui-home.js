// Seam (fork of TwinDesk) — Copyright (C) 2026 inukaasith & Seam contributors. GPL-3.0, see LICENSE.
// Home Control Center (Option A UI): live connected devices strip, 1-click Quick Action tiles
// (Extend, Mirror, Laptop Sound, Mouse & Keyboard, Clipboard, Send Files), and quick jumps.
'use strict';

(() => {
  const go = (id) => window.dispatchEvent(new CustomEvent('macshare-go', { detail: id }));

  function sharingAny(s) {
    const p = s && s.pcScreen;
    if (!p) return false;
    const tg = Array.isArray(p.targets) ? p.targets : null;
    return tg && tg.length ? tg.some((x) => x.mode !== 'off' || (x.more || []).length > 0) : p.mode !== 'off';
  }

  function sharingMode(s, mode) {
    const p = s && s.pcScreen;
    if (!p) return false;
    const tg = Array.isArray(p.targets) ? p.targets : null;
    if (tg && tg.length) return tg.some((x) => x.mode === mode);
    return p.mode === mode;
  }

  function soundSending(s) {
    if (!s || !s.audio) return false;
    if (s.audio.sending || s.audio.send) return true;
    const routes = s.audio.routes;
    return Array.isArray(routes) && routes.some((r) => r && (r.send || r.sending));
  }

  function isLinked(s) {
    if (!s) return false;
    if (s.link && s.link.state === 'connected') return true;
    if (s.phone && s.phone.connected) return true;
    return Array.isArray(s.peers) && s.peers.some((p) => p && p.state === 'connected');
  }

  function hasPhone(s) {
    if (!s) return false;
    if (s.phone && s.phone.connected) return true;
    if (s.peer && (s.peer.os === 'android' || s.peer.os === 'ios')) return true;
    return Array.isArray(s.peers) && s.peers.some((p) => p && p.state === 'connected' && (p.os === 'android' || p.os === 'ios'));
  }

  UI.tab({
    id: 'home',
    order: -10,
    title: 'Home',
    heading: 'Control Center',
    icon: 'overview',
    color: 'linear-gradient(#5ac8fa, #0a84ff)',
    desc: 'Your connected devices and 1-click controls.',
    hidden: () => false,
    build(body) {
      const { el, api } = UI;
      const t = (...args) => I18n.t(...args);

      // 1. Connected Devices Hero Card
      const devList = el('div', { class: 'seam-dev-strip' });
      const pairBtn = UI.button(t('+ Pair device'), () => go('connection'), 'small primary');
      const devHead = el('div', { class: 'seam-sec-head' }, [
        el('span', { class: 'seam-sec-title', text: t('Connected devices') }),
        pairBtn,
      ]);
      const devCard = el('div', { class: 'card seam-home-card keep-on' }, [devHead, devList]);

      // 2. Quick Actions Grid (6 live 1-click tiles)
      const makeTile = (id, title, sub, iconName, onClick) => {
        const badge = el('span', { class: 'seam-qa-badge' });
        const subEl = el('div', { class: 'seam-qa-sub', text: sub });
        const btn = el('button', { class: 'seam-qa-tile', attrs: { type: 'button', 'data-qa': id } }, [
          el('div', { class: 'seam-qa-top' }, [
            el('span', { class: 'seam-qa-ico' }, [UI.icon(iconName)]),
            badge,
          ]),
          el('div', { class: 'seam-qa-title', text: title }),
          subEl,
        ]);
        btn.onclick = onClick;
        return { btn, badge, subEl };
      };

      const qaExtend = makeTile('extend', t('Extend Display'), t('Virtual 2nd monitor'), 'multi', () => {
        if (!isLinked(UI.state)) return go('pc-mac');
        const on = sharingMode(UI.state, 'extend');
        if (api.setPcScreenMode) api.setPcScreenMode(on ? 'off' : 'extend');
        else go('pc-mac');
      });
      const qaMirror = makeTile('mirror', t('Mirror Screen'), t('Duplicate this screen'), 'display', () => {
        if (!isLinked(UI.state)) return go('pc-mac');
        const on = sharingMode(UI.state, 'mirror');
        if (api.setPcScreenMode) api.setPcScreenMode(on ? 'off' : 'mirror');
        else go('pc-mac');
      });
      const qaSound = makeTile('sound', t('Laptop Sound'), t('Stream PC audio'), 'audio', () => {
        if (!isLinked(UI.state)) return go('audio');
        const on = soundSending(UI.state);
        if (api.setAudio) api.setAudio({ send: !on });
        else go('audio');
      });
      const qaKvm = makeTile('kvm', t('Mouse & Keyboard'), t('Edge-share cursor'), 'cursor', () => {
        if (!isLinked(UI.state)) return go('cursor');
        const s = UI.state;
        const on = !!(s && s.kvm && s.kvm.mouse && s.kvm.linked && !(s.kvmState && s.kvmState.paused));
        if (api.setKvm) api.setKvm(on ? { shared: false } : { mouse: true, shared: true });
        else go('cursor');
      });
      const qaClip = makeTile('clip', t('Clipboard Sync'), t('Copy & paste across devices'), 'clipboard', () => {
        const on = !!(UI.state && UI.state.clipboard && UI.state.clipboard.enabled);
        if (api.setClipboard) api.setClipboard({ enabled: !on });
        else go('clipboard');
      });
      const qaFiles = makeTile('files', t('Send Files'), t('Drop or browse shared files'), 'files', () => go('files'));

      const qaGrid = el('div', { class: 'seam-qa-grid' }, [
        qaExtend.btn, qaMirror.btn, qaSound.btn, qaKvm.btn, qaClip.btn, qaFiles.btn,
      ]);
      const qaSection = el('div', { class: 'seam-home-sec' }, [
        el('div', { class: 'seam-sec-head' }, [
          el('span', { class: 'seam-sec-title', text: t('Quick actions') }),
          UI.button(t('All display settings ›'), () => go('pc-mac'), 'small'),
        ]),
        qaGrid,
      ]);

      // 3. Quick Jump Cards (Photos & Files + Phone & Security)
      const makeJumpRow = (title, hint, target, iconName, onClick) => {
        const btn = el('button', { class: 'seam-jump-item', attrs: { type: 'button' } }, [
          el('span', { class: 'seam-jump-ico' }, [UI.icon(iconName)]),
          el('div', { class: 'seam-jump-text' }, [
            el('div', { class: 'seam-jump-title', text: title }),
            el('div', { class: 'seam-jump-hint', text: hint }),
          ]),
          el('span', { class: 'seam-jump-chev', text: '›' }),
        ]);
        btn.onclick = onClick || (() => go(target));
        return btn;
      };

      const filesCard = el('div', { class: 'card seam-home-card keep-on' }, [
        el('div', { class: 'seam-sec-head' }, [el('span', { class: 'seam-sec-title', text: t('Photos & Files') })]),
        el('div', { class: 'seam-jump-list' }, [
          makeJumpRow(t('Photos'), t('Browse & drag photos straight to desktop'), 'media', 'photo', () => go(hasPhone(UI.state) ? 'media' : 'connection')),
          makeJumpRow(t('File Sharing'), t('Send files or mount shared folders'), 'files', 'files'),
          makeJumpRow(t('Clipboard'), t('Recent synced text & images'), 'clipboard', 'clipboard'),
        ]),
      ]);

      const phoneCard = el('div', { class: 'card seam-home-card keep-on' }, [
        el('div', { class: 'seam-sec-head' }, [el('span', { class: 'seam-sec-title', text: t('Phone & System') })]),
        el('div', { class: 'seam-jump-list' }, [
          makeJumpRow(t('Notifications & Calls'), t('View alerts, texts & answer calls'), 'notifications', 'bell'),
          makeJumpRow(t('Login & UAC (Full KVM)'), t('Unlock PC from phone & cross UAC'), 'fullkvm', 'fullkvm'),
          makeJumpRow(t('About & Fork Sync'), t('Seam updates, credits & upstream sync'), 'about', 'about'),
        ]),
      ]);

      const bottomGrid = el('div', { class: 'seam-home-split' }, [filesCard, phoneCard]);

      body.append(devCard, qaSection, bottomGrid);

      const paintQa = (tile, active, activeText, offText) => {
        tile.btn.classList.toggle('active', !!active);
        tile.badge.textContent = active ? activeText : offText;
        tile.badge.classList.toggle('on', !!active);
      };

      let lastDevKey = '';
      return (s) => {
        // Build device pills for Mesh (s.peers) or 1-to-1 (s.phone / s.peer)
        const devs = [];
        if (Array.isArray(s.peers) && s.peers.length) {
          for (const p of s.peers) {
            devs.push({
              id: p.id,
              name: p.name || p.id,
              os: p.os || 'android',
              connected: p.state === 'connected',
              selected: !!p.selected,
              sub: p.state === 'connected'
                ? (p.rtt != null ? `${p.rtt} ms` : t('Connected')) + (p.battery != null ? ` · ${p.battery}%` : '')
                : (p.nearby ? t('Nearby · Click to connect') : t('Offline')),
              nearby: !!p.nearby,
              isPhone: p.os === 'android' || p.os === 'ios',
            });
          }
        } else {
          if (s.phone && Array.isArray(s.phone.nearby)) {
            for (const d of s.phone.nearby) {
              devs.push({
                id: d.id,
                name: d.name || d.id,
                os: d.os || 'android',
                connected: !!d.connected,
                selected: !!d.connected,
                sub: d.connected ? t('Connected') : t('Nearby · Click to connect'),
                nearby: true,
                isPhone: true,
              });
            }
          }
          if (s.link && s.link.state === 'connected' && s.peer && s.peer.os !== 'android' && s.peer.os !== 'ios') {
            devs.push({
              id: s.peer.id,
              name: s.peer.name || s.link.macName || t('Computer'),
              os: s.peer.os || 'win',
              connected: true,
              selected: true,
              sub: s.link.rtt != null ? `${s.link.rtt} ms` : t('Connected'),
              nearby: true,
              isPhone: false,
            });
          }
        }

        const devKey = JSON.stringify(devs);
        if (devKey !== lastDevKey) {
          lastDevKey = devKey;
          if (!devs.length) {
            devList.replaceChildren(el('div', { class: 'seam-dev-empty' }, [
              el('span', { text: t('No devices connected yet. Open Seam on your phone or tablet to pair.') }),
            ]));
          } else {
            devList.replaceChildren(...devs.map((d) => {
              const card = el('button', {
                class: 'seam-dev-chip' + (d.selected ? ' selected' : '') + (d.connected ? ' live' : ''),
                attrs: { type: 'button' },
              }, [
                el('span', { class: 'dot ' + (d.connected ? 'good' : d.nearby ? 'warn' : '') }),
                el('div', { class: 'seam-dev-meta' }, [
                  el('div', { class: 'seam-dev-name', text: d.name, attrs: { 'data-literal': '' } }),
                  el('div', { class: 'seam-dev-sub', text: d.sub, attrs: { 'data-literal': '' } }),
                ]),
              ]);
              card.onclick = () => {
                if (d.connected && api.setActivePeer) api.setActivePeer(d.id);
                else if (d.isPhone && api.connectPhone) api.connectPhone(d.id);
                else go('connection');
              };
              return card;
            }));
          }
        }

        // Paint live Quick Action tiles
        const extOn = sharingMode(s, 'extend');
        const mirOn = sharingMode(s, 'mirror');
        const sndOn = soundSending(s);
        const kvmOn = !!(s.kvm && s.kvm.mouse && s.kvm.linked && !(s.kvmState && s.kvmState.paused));
        const clpOn = !!(s.clipboard && s.clipboard.enabled);

        paintQa(qaExtend, extOn, t('LIVE'), t('Off'));
        paintQa(qaMirror, mirOn, t('LIVE'), t('Off'));
        paintQa(qaSound, sndOn, t('ON'), t('Off'));
        paintQa(qaKvm, kvmOn, t('ON'), t('Off'));
        paintQa(qaClip, clpOn, t('ON'), t('Off'));
        paintQa(qaFiles, false, t('Open'), t('Open'));
      };
    },
  });
})();
