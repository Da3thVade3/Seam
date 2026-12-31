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

      // 0. AI Agents Live Card (Antigravity, Claude Code, Cursor, Gemini CLI, Windsurf, Copilot, Codex)
      const agTitle = el('span', { class: 'seam-sec-title', text: t('AI Agents Live') });
      const agBadge = el('span', { class: 'seam-qa-badge' });
      const agMode = el('select', { class: 'select', attrs: { 'aria-label': t('Phone approval mode') }, style: 'max-width:210px;font-size:12px;padding:4px 8px' }, [
        el('option', { attrs: { value: 'elevated' }, text: t('Phone approve: Elevated') }),
        el('option', { attrs: { value: 'commands' }, text: t('Phone approve: Commands') }),
        el('option', { attrs: { value: 'all' }, text: t('Phone approve: All edits') }),
        el('option', { attrs: { value: 'off' }, text: t('Phone approve: Off') }),
      ]);
      agMode.onchange = () => api.setAgent && api.setAgent({ approveMode: agMode.value });
      const agHead = el('div', { class: 'seam-sec-head' }, [
        el('div', { style: 'display:flex;align-items:center;gap:8px' }, [
          agTitle,
          agBadge,
        ]),
        agMode,
      ]);
      const agFocus = el('div', { style: 'font-size:13px;font-weight:500;margin-top:6px' });
      const agBarTrack = el('div', { style: 'height:6px;border-radius:999px;background:rgba(128,128,140,.22);overflow:hidden;margin-top:8px' });
      const agBarFill = el('div', { style: 'height:100%;width:0%;background:var(--accent,#0a84ff);border-radius:999px;transition:width .25s ease' });
      agBarTrack.append(agBarFill);
      const agSteps = el('div', { style: 'display:flex;flex-direction:column;gap:4px;margin-top:8px;font-size:12px' });
      const agAskSummary = el('div', { style: 'font-weight:600;font-size:13px' });
      const agAskDetail = el('div', { class: 'hint', style: 'font-family:monospace;font-size:11px;word-break:break-all;margin-top:2px' });
      const agAskBtns = el('div', { style: 'display:flex;gap:8px;margin-top:8px;flex-wrap:wrap' });
      const agAskBox = el('div', { style: 'margin-top:10px;padding:10px 12px;border-radius:10px;background:rgba(255,159,10,.14);border:1px solid rgba(255,159,10,.4)' }, [
        agAskSummary,
        agAskDetail,
        agAskBtns,
      ]);
      agAskBox.hidden = true;
      const agHooksRow = el('div', { style: 'display:flex;gap:6px;flex-wrap:wrap;margin-top:10px;padding-top:10px;border-top:1px solid var(--border,rgba(128,128,140,.18))' });
      const agCard = el('div', { class: 'card seam-home-card keep-on' }, [agHead, agFocus, agBarTrack, agSteps, agAskBox, agHooksRow]);

      // 1. Connected Devices Hero Card
      const devList = el('div', { class: 'seam-dev-strip' });
      const pairBtn = UI.button(t('+ Pair device'), () => go('connection'), 'small primary');
      const devHead = el('div', { class: 'seam-sec-head' }, [
        el('span', { class: 'seam-sec-title', text: t('Connected devices') }),
        pairBtn,
      ]);
      const devCard = el('div', { class: 'card seam-home-card keep-on' }, [devHead, devList]);

      // 1b. Selected Device Controls (works for whichever phone, tablet or PC is selected!)
      const ctlTitle = el('span', { class: 'seam-sec-title' });
      const ctlOpen = UI.button(t('Overview ›'), () => go('overview'), 'small');
      const ctlRow = el('div', { class: 'seam-dev-strip' });
      const ctlVolWrap = el('div', { class: 'seam-sec-head', style: 'margin-top:8px;gap:10px' });
      const ctlVolLbl = el('span', { class: 'hint', text: t('Volume') });
      const ctlVol = el('input', { attrs: { type: 'range', min: '0', max: '100', value: '50' }, style: 'flex:1;accent-color:var(--accent)' });
      const ctlVolVal = el('span', { class: 'hint', text: '50%' });
      ctlVolWrap.append(ctlVolLbl, ctlVol, ctlVolVal);
      const ctlCard = el('div', { class: 'card seam-home-card keep-on' }, [
        el('div', { class: 'seam-sec-head' }, [ctlTitle, ctlOpen]),
        ctlRow,
        ctlVolWrap,
      ]);
      ctlCard.hidden = true;
      let ctlVolTimer = null;
      let ctlVolIsPhone = true;
      ctlVol.oninput = () => {
        const pct = Number(ctlVol.value);
        ctlVolVal.textContent = `${pct}%`;
        clearTimeout(ctlVolTimer);
        ctlVolTimer = setTimeout(() => {
          if (!api.deviceDo) return;
          const level = Math.max(0, Math.min(1, pct / 100));
          api.deviceDo(ctlVolIsPhone ? { do: 'volume', stream: 'media', level } : { do: 'volume', level });
        }, 70);
      };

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
          makeJumpRow(t('Phone Files'), t('Photos, Videos, Docs & Downloads — drag straight to desktop'), 'pfiles', 'folder', () => {
            if (!hasPhone(UI.state)) return go('connection');
            window.dispatchEvent(new CustomEvent('seam-pfiles-cat', { detail: 'photos' }));
            go('pfiles');
          }),
          makeJumpRow(t('File Sharing'), t('Send files, drag across edge & paste'), 'files', 'files'),
          makeJumpRow(t('Clipboard'), t('Recent synced text & images'), 'clipboard', 'clipboard'),
        ]),
      ]);

      const phoneCard = el('div', { class: 'card seam-home-card keep-on' }, [
        el('div', { class: 'seam-sec-head' }, [el('span', { class: 'seam-sec-title', text: t('Phone & System') })]),
        el('div', { class: 'seam-jump-list' }, [
          makeJumpRow(t('Notifications & Calls'), t('View alerts, texts & answer calls'), 'notifications', 'bell'),
          makeJumpRow(t('Security & Unlock'), t('Lock-screen KVM, UAC & phone unlock'), 'fullkvm', 'fullkvm'),
          makeJumpRow(t('About & Fork Sync'), t('Seam updates, credits & upstream sync'), 'about', 'about'),
        ]),
      ]);

      const bottomGrid = el('div', { class: 'seam-home-split' }, [filesCard, phoneCard]);

      body.append(agCard, devCard, ctlCard, qaSection, bottomGrid);

      const paintQa = (tile, active, activeText, offText) => {
        tile.btn.classList.toggle('active', !!active);
        tile.badge.textContent = active ? activeText : offText;
        tile.badge.classList.toggle('on', !!active);
      };

      let lastDevKey = '';
      let lastCtlKey = '';
      let lastAgKey = '';
      return (s) => {
        // Paint Antigravity Live Card
        const ag = s.agent;
        if (!ag) {
          agCard.hidden = true;
        } else {
          agCard.hidden = false;
          if (ag.approveMode && agMode.value !== ag.approveMode) agMode.value = ag.approveMode;
          const agKey = JSON.stringify({
            active: ag.active, agent: ag.agent, agentLabel: ag.agentLabel, status: ag.status, title: ag.title, focus: ag.focus,
            done: ag.done, total: ag.total, progress: ag.progress, steps: ag.steps,
            pending: ag.pending ? { id: ag.pending.id, summary: ag.pending.summary, detail: ag.pending.detail } : null,
            agents: Array.isArray(ag.agents) ? ag.agents.map((x) => [x.id, x.connected, x.installed]) : [],
          });
          if (agKey !== lastAgKey) {
            lastAgKey = agKey;
            const live = ag.active || !!ag.pending;
            agTitle.textContent = (live && ag.agentLabel) ? `${ag.agentLabel} Live` : t('AI Agents Live');
            const badgeText = ag.status === 'waiting' ? t('APPROVAL')
              : ag.status === 'done' ? t('DONE')
                : ag.status === 'error' ? t('ERROR')
                  : live ? t('LIVE') : t('Ready');
            agBadge.textContent = badgeText;
            agBadge.classList.toggle('on', live || ag.status === 'done');
            const pctStr = ag.total > 0 ? ` (${ag.done}/${ag.total})` : '';
            agFocus.textContent = live || ag.status === 'done' || ag.status === 'error'
              ? `${ag.focus || ag.title || t('Working…')}${pctStr}`
              : t('Click any AI coding agent below to sync its live progress & phone approvals.');
            agBarTrack.hidden = !(live || ag.status === 'done');
            const pct = ag.progress >= 0 ? ag.progress : (live ? 35 : 0);
            agBarFill.style.width = `${Math.max(0, Math.min(100, pct))}%`;
            agBarFill.style.background = ag.status === 'waiting' ? '#ff9f0a' : ag.status === 'done' ? '#30d158' : 'var(--accent,#0a84ff)';
            const steps = Array.isArray(ag.steps) ? ag.steps : [];
            agSteps.hidden = !steps.length;
            if (steps.length) {
              agSteps.replaceChildren(...steps.map((st) => {
                const icon = st.status === 'done' ? '✓' : st.status === 'in_progress' ? '●' : st.status === 'failed' ? '✕' : '○';
                const row = el('div', { style: 'display:flex;gap:6px;align-items:center;opacity:' + (st.status === 'done' ? '0.65' : '1') }, [
                  el('span', { text: icon, style: 'width:14px;text-align:center;color:' + (st.status === 'done' ? '#30d158' : st.status === 'in_progress' ? 'var(--accent,#0a84ff)' : 'inherit') }),
                  el('span', { text: st.title, attrs: { 'data-literal': '' } }),
                ]);
                return row;
              }));
            }
            if (ag.pending && api.agentReply) {
              agAskBox.hidden = false;
              agAskSummary.textContent = ag.pending.summary || t('Approval requested');
              agAskDetail.textContent = ag.pending.detail || '';
              agAskDetail.hidden = !ag.pending.detail;
              const pid = ag.pending.id;
              agAskBtns.replaceChildren(
                UI.button(t('Approve'), () => api.agentReply({ id: pid, decision: 'allow' }), 'small primary'),
                UI.button(t('Deny'), () => api.agentReply({ id: pid, decision: 'deny' }), 'small'),
                UI.button(t('Ask on PC'), () => api.agentReply({ id: pid, decision: 'ask' }), 'small'),
              );
            } else {
              agAskBox.hidden = true;
            }
            const agents = Array.isArray(ag.agents) ? ag.agents : [];
            agHooksRow.hidden = !agents.length;
            if (agents.length) {
              agHooksRow.replaceChildren(...agents.map((a) => {
                const b = el('button', {
                  class: 'btn small' + (a.connected ? ' primary' : ''),
                  attrs: { type: 'button', title: a.connected ? t('Connected — click to disconnect {name}', { name: a.label }) : t('Click to connect {name} hooks', { name: a.label }) },
                  style: 'display:inline-flex;align-items:center;gap:5px;font-size:11.5px;padding:4px 9px;opacity:' + (a.connected || a.installed ? '1' : '0.7'),
                }, [
                  el('span', { style: 'width:6px;height:6px;border-radius:50%;background:' + (a.connected ? '#30d158' : a.installed ? 'var(--muted,#8e94a0)' : 'rgba(128,128,140,.4)') }),
                  el('span', { text: a.label, attrs: { 'data-literal': '' } }),
                ]);
                b.onclick = () => api.setAgentHook && api.setAgentHook({ id: a.id, enable: !a.connected });
                return b;
              }));
            }
          }
        }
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

        // Paint Selected Device Controls card (Phone, Tablet or remote PC)
        const selPeer = devs.find((d) => d.selected && d.connected) || devs.find((d) => d.connected) || null;
        const phCtl = s.phone && s.phone.ctl ? s.phone.ctl : null;
        const pcCtl = s.peerCtl || null;
        const activeCtl = (selPeer && selPeer.isPhone) ? phCtl : (pcCtl || phCtl);
        if (!selPeer || !api.deviceDo) {
          ctlCard.hidden = true;
          lastCtlKey = '';
        } else {
          ctlCard.hidden = false;
          ctlTitle.textContent = t('{name} controls', { name: selPeer.name });
          ctlVolIsPhone = !!selPeer.isPhone;
          const ringing = !!(activeCtl && activeCtl.ringing);
          const qs = selPeer.isPhone ? (activeCtl && activeCtl.qs ? activeCtl.qs : (s.phone && s.phone.qs ? s.phone.qs : null)) : null;
          const viewed = !!(s.phone && s.phone.viewed);
          const dex = selPeer.isPhone && s.phone && s.phone.bridge && s.phone.bridge.dex ? s.phone.bridge.dex : null;
          const ctlKey = JSON.stringify({
            id: selPeer.id,
            isPhone: selPeer.isPhone,
            ringing,
            viewed,
            dexSup: !!(dex && dex.supported),
            dexAct: !!(dex && dex.active),
            dexBusy: !!(dex && dex.busy),
            dnd: qs ? qs.dnd : (activeCtl && activeCtl.dnd),
            torch: qs ? qs.torch : undefined,
            rotate: qs ? qs.rotate : undefined,
            ringer: qs ? qs.ringer : undefined,
            sleep: !!(activeCtl && activeCtl.can && activeCtl.can.sleep),
          });
          if (ctlKey !== lastCtlKey) {
            lastCtlKey = ctlKey;
            const btns = [];
            const mkBtn = (label, active, onClick, disabled = false) => {
              const b = UI.button(label, onClick, 'small' + (active ? ' primary' : ''));
              b.disabled = disabled;
              btns.push(b);
            };
            if (selPeer.isPhone && api.phoneScreen) {
              mkBtn(t('Show screen'), viewed, () => api.phoneScreen(!viewed));
            }
            if (selPeer.isPhone && api.phoneDex && dex && dex.supported) {
              mkBtn(dex.busy ? t('DeX…') : dex.active ? t('Exit DeX') : t('New DeX'), !!dex.active, () => api.phoneDex(!dex.active), !!dex.busy);
            }
            mkBtn(t('Lock'), false, () => api.deviceDo({ do: 'lock' }));
            mkBtn(ringing ? t('Stop ringing') : t('Ring'), ringing, () => api.deviceDo({ do: ringing ? 'ringStop' : 'ring' }));
            if (selPeer.isPhone && qs) {
              if (typeof qs.dnd === 'boolean') mkBtn(t('Do not disturb'), qs.dnd, () => api.deviceDo({ do: 'qs', id: 'dnd', on: !qs.dnd }));
              if (typeof qs.torch === 'boolean') mkBtn(t('Torch'), qs.torch, () => api.deviceDo({ do: 'qs', id: 'torch', on: !qs.torch }));
              if (typeof qs.rotate === 'boolean') mkBtn(t('Auto-rotate'), qs.rotate, () => api.deviceDo({ do: 'qs', id: 'rotate', on: !qs.rotate }));
              if (qs.ringer) {
                const nextR = qs.ringer === 'ring' ? 'vibrate' : qs.ringer === 'vibrate' ? 'silent' : 'ring';
                mkBtn(t('Ringer: {mode}', { mode: qs.ringer }), qs.ringer !== 'ring', () => api.deviceDo({ do: 'ringer', mode: nextR }));
              }
            } else if (!selPeer.isPhone) {
              if (activeCtl && activeCtl.can && activeCtl.can.sleep) mkBtn(t('Sleep'), false, () => api.deviceDo({ do: 'sleep' }));
              if (activeCtl && activeCtl.can && activeCtl.can.dnd && typeof activeCtl.dnd === 'boolean') {
                mkBtn(t('Do not disturb'), activeCtl.dnd, () => api.deviceDo({ do: 'dnd', on: !activeCtl.dnd }));
              }
            }
            ctlRow.replaceChildren(...btns);
          }
          const vol = selPeer.isPhone
            ? (qs && typeof qs.volume === 'number' ? qs.volume : null)
            : (activeCtl && typeof activeCtl.volume === 'number' ? activeCtl.volume : null);
          ctlVolWrap.hidden = vol == null;
          if (vol != null && document.activeElement !== ctlVol) {
            const pct = Math.round(vol * 100);
            ctlVol.value = String(pct);
            ctlVolVal.textContent = `${pct}%`;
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
