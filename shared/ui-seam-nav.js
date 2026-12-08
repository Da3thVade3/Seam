// Seam (fork of TwinDesk) — Copyright (C) 2026 inukaasith & Seam contributors. GPL-3.0, see LICENSE.
// Option A 5-Tab Navigation + Contextual Sub-Tab Pill Strip.
// Groups all ~25+ existing tabs cleanly into 5 intuitive top-level destinations without removing
// or breaking a single feature, deep-link, tray action, or upstream tab.
'use strict';

(() => {
  const SECTIONS = [
    { id: 'home',     title: 'Home',           icon: 'overview',      color: 'linear-gradient(#5ac8fa, #0a84ff)' },
    { id: 'screen',   title: 'Screen & Input', icon: 'display',       color: 'linear-gradient(#64d2ff, #0a84ff)' },
    { id: 'files',    title: 'Photos & Files', icon: 'files',         color: 'linear-gradient(#32d74b, #00c7be)' },
    { id: 'phone',    title: 'Phone',          icon: 'phone',         color: 'linear-gradient(#ff6482, #ff375f)' },
    { id: 'settings', title: 'Settings',       icon: 'general',       color: 'linear-gradient(#98989d, #636366)' },
  ];

  const BUCKET = {
    home: 'home',

    'pc-mac': 'screen',
    'mac-pc': 'screen',
    mirror: 'screen',
    audio: 'screen',
    cursor: 'screen',
    keyboard: 'screen',
    apps: 'screen',
    papps: 'screen',
    remote: 'screen',
    deck: 'screen',
    camera: 'screen',
    airplay: 'screen',
    web: 'screen',

    media: 'files',
    files: 'files',
    pfiles: 'files',
    mount: 'files',
    clipboard: 'files',
    rezume: 'files',
    activity: 'files',
    terminal: 'files',
    drop: 'files',

    calls: 'phone',
    messages: 'phone',
    notifications: 'phone',

    overview: 'settings',
    connection: 'settings',
    multi: 'settings',
    meshmgr: 'settings',
    fullkvm: 'settings',
    biounlock: 'settings',
    iossign: 'settings',
    debug: 'settings',
    general: 'settings',
    about: 'settings',
  };

  // Redundant or unused tabs hidden from Seam's sub-tab pill strip.
  // Deep-links (e.g. Overview › from Home, Debug inside General › Advanced) still open cleanly.
  const SHED = new Set([
    'airplay',
    'web',
    'mac-pc',
    'receive',
    'apps',
    'deck',
    'drop',
    'activity',
    'iossign',
    'meshmgr',
    'biounlock',
    'media',
    'debug',
    'overview',
    'android-overview',
    'ios-overview',
  ]);

  function isShed(id) {
    return SHED.has(id);
  }

  function sectionOf(def) {
    if (!def) return 'settings';
    if (def.web) return 'screen';
    const base = UI.baseOf ? UI.baseOf(def) : def.id;
    return BUCKET[base] || BUCKET[def.id] || 'settings';
  }

  function create({ nav, subnav, views, orderOf, show }) {
    const { el } = UI;
    const t = (...args) => window.I18n.t(...args);
    const lastTab = new Map(); // sectionId -> last visited tabId
    const buttons = new Map(); // sectionId -> { li, btn, stateEl }
    let activeSection = 'home';
    let lastSubKey = '';

    // Render 5 crisp top-level items in #nav
    nav.replaceChildren();
    for (const sec of SECTIONS) {
      const tile = el('span', { class: 'tile' }, [UI.icon(sec.icon)]);
      tile.style.background = sec.color;
      const stateEl = el('span', { class: 'state' });
      const btn = el('button', {
        class: 'nav-item seam-sec-btn',
        attrs: { role: 'tab', 'data-section': sec.id },
      }, [
        tile,
        el('span', { class: 'label', text: t(sec.title) }),
        stateEl,
      ]);
      btn.onclick = () => {
        const vis = visibleIn(sec.id, UI.state);
        if (!vis.length) return;
        const remembered = lastTab.get(sec.id);
        const pick = vis.find((v) => v.def.id === remembered) || vis[0];
        show(pick.def.id, true);
      };
      const li = el('li', {}, [btn]);
      nav.append(li);
      buttons.set(sec.id, { li, btn, stateEl });
    }

    function isHidden(v, s) {
      if (!v || v.def.navHidden) return true;
      if (UI.tourPeek === v.def.id) return false;
      const base = UI.baseOf ? UI.baseOf(v.def) : v.def.id;
      if (SHED.has(v.def.id) || SHED.has(base)) return true;
      if (UI.webDev) return !v.def.web && !(UI.WEB_KEEP && UI.WEB_KEEP.includes(v.def.id));
      if (v.def.web) return true;
      return !!(s && v.def.hidden && v.def.hidden(s));
    }

    function visibleIn(secId, s) {
      const out = [];
      for (const v of views.values()) {
        if (sectionOf(v.def) !== secId) continue;
        if (isHidden(v, s)) continue;
        out.push(v);
      }
      out.sort((a, b) => orderOf(a.def) - orderOf(b.def));
      return out;
    }

    function badgeOf(v, s, isLinked) {
      if (!s) return '';
      let b = v.def.badge ? v.def.badge(s) : v.def.phase ? 'P' + v.def.phase : '';
      if (b === 'on' && !isLinked && window.FeatureArt && !FeatureArt.FREE.includes(v.def.id)) b = 'warn';
      return b || '';
    }

    function sync(current, s, isLinked) {
      if (current) {
        activeSection = sectionOf(current.def);
        lastTab.set(activeSection, current.def.id);
      }
      for (const sec of SECTIONS) {
        const entry = buttons.get(sec.id);
        const vis = visibleIn(sec.id, s);
        entry.li.hidden = vis.length === 0;
        const isAct = sec.id === activeSection;
        entry.btn.classList.toggle('active', isAct);
        entry.btn.setAttribute('aria-selected', isAct ? 'true' : 'false');

        // Aggregate badge across all visible tabs in this bucket
        let agg = '';
        for (const v of vis) {
          const b = badgeOf(v, s, isLinked);
          if (!b) continue;
          if (b !== 'on' && b !== 'warn') { agg = b; break; }
          if (b === 'on') agg = 'on';
          else if (!agg) agg = 'warn';
        }
        entry.stateEl.className = 'state' + (agg === 'on' ? ' on' : agg === 'warn' ? ' warn' : '');
        entry.stateEl.textContent = agg === 'on' || agg === 'warn' ? '' : agg;
      }

      if (!subnav) return;
      const curVis = visibleIn(activeSection, s);
      if (curVis.length <= 1) {
        subnav.hidden = true;
        lastSubKey = '';
        return;
      }
      subnav.hidden = false;
      const curId = current ? current.def.id : '';
      const key = curVis.map((v) => `${v.def.id}:${v.def.id === curId ? 1 : 0}:${badgeOf(v, s, isLinked)}`).join('|');
      if (key === lastSubKey) return;
      lastSubKey = key;

      subnav.replaceChildren(...curVis.map((v) => {
        const b = badgeOf(v, s, isLinked);
        const kids = [el('span', { class: 'seam-pill-label', text: t(v.def.title) })];
        if (b === 'on' || b === 'warn') kids.push(el('span', { class: 'seam-pill-dot ' + b }));
        else if (b) kids.push(el('span', { class: 'seam-pill-badge', text: b }));
        const pill = el('button', {
          class: 'seam-sub-pill' + (v.def.id === curId ? ' active' : ''),
          attrs: { type: 'button', role: 'tab', 'aria-selected': v.def.id === curId ? 'true' : 'false' },
        }, kids);
        pill.onclick = () => show(v.def.id, true);
        return pill;
      }));
    }

    function moveFocus(delta) {
      const visSecs = SECTIONS.filter((sec) => !buttons.get(sec.id).li.hidden);
      if (!visSecs.length) return;
      const i = Math.max(0, visSecs.findIndex((sec) => sec.id === activeSection));
      const next = visSecs[(i + delta + visSecs.length) % visSecs.length];
      buttons.get(next.id).btn.click();
      buttons.get(next.id).btn.focus();
    }

    return { sync, sectionOf, visibleIn, moveFocus };
  }

  window.SeamNav = { create, sectionOf, SECTIONS, SHED, isShed };
})();
