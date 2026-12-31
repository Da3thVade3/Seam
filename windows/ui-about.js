// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// About tab (same cards on all three apps): the app icon and version, update checks, the
// maker, this computer, the app's build and the licence. Facts come from shared/about.js.
'use strict';

UI.tab({
  id: 'about',
  order: 110,
  title: I18n.t('About'),
  color: 'linear-gradient(#64d2ff, #0a84ff)',
  desc: '',
  bottom: true,
  badge: (s) => (s.updates && s.updates.available ? '1' : ''),
  build(body) {
    const { el, api } = UI;
    const link = (label, key) => UI.button(label, () => api.openLink(key), 'small');
    // A card of label → value rows; set({label: text}) fills them and hides the empty ones.
    const facts = (title, labels) => {
      const vals = {};
      const rows = labels.map((label) => {
        vals[label] = el('span', { class: 'value selectable', attrs: { 'data-literal': '' } });
        return UI.row(I18n.t(label), '', [vals[label]]);
      });
      const card = UI.card(title, rows, { cls: 'keep-on' });
      card.set = (map) => labels.forEach((label, i) => {
        const t = map[label];
        vals[label].textContent = t == null ? '' : String(t);
        rows[i].hidden = t == null || t === '';
      });
      return card;
    };
    const nameEl = el('div', { class: 'about-name', text: 'Seam', attrs: { 'data-literal': '' } });
    const verEl = el('div', { class: 'about-ver', attrs: { 'data-literal': '' } });
    const hero = el('div', { class: 'card about-hero keep-on' }, [
      el('div', { class: 'about-icon', attrs: { role: 'img', 'aria-label': I18n.t('Seam icon') } }),
      nameEl,
      verEl,
      el('div', { class: 'about-tag', text: I18n.t('All your computers and phones as one desk · Fork of TwinDesk') }),
    ]);

    // Updates: new releases of TwinDesk on GitHub.
    const updStatus = el('span', { class: 'value' });
    const updCheck = UI.button(I18n.t('Check now'), () => api.checkUpdates(), 'small');
    const updNotes = UI.button(I18n.t('What’s New'), () => window.UpdaterModal && window.UpdaterModal.show(), 'small');
    const updUnskip = UI.button(I18n.t('Don’t skip'), () => api.unskipUpdate && api.unskipUpdate(), 'small');
    const updGet = UI.button(I18n.t('Download'), () => api.openUpdate(), 'small primary'); // Install now where this copy updates in place
    const updWeb = UI.button(I18n.t('Download'), () => api.openLink('releases'), 'small'); // the release on GitHub, beside Install now
    const updSync = api.forkSync ? UI.button(I18n.t('Sync fork'), () => { if (forkCard) forkCard.scrollIntoView({ behavior: 'smooth', block: 'center' }); runForkOp('sync', { strategy: 'safe' }); }, 'small primary') : null;
    const updRow = UI.row('Seam', '', [updStatus, updNotes, updUnskip, ...(updSync ? [updSync] : []), updGet, updWeb, updCheck], { literal: true });
    const updAuto = UI.switch((v) => api.setUpdates({ auto: v }), { label: I18n.t('Check for updates automatically') });
    // Install updates by themselves (shared/selfupdate.js), where this copy can update in place.
    const updInstall = UI.switch((v) => api.setUpdates({ install: v }), { label: I18n.t('Install updates automatically') });
    const instRow = UI.row(I18n.t('Install automatically'), I18n.t('Downloads a new version and installs it while this computer is idle. Settings and permissions stay'), [updInstall]);

    const autoRow = UI.row(I18n.t('Check automatically'), I18n.t('Looks for new releases on GitHub every few hours'), [updAuto]);

    // Personal fork sync (shared/forksync.js): pull upstream InukaAsith/TwinDesk, detect overlaps with custom features, test, push, patch/build.
    let forkCard = null;
    let forkState = null;
    let forkBusy = false;
    let forkCheckedOnce = false;
    let runForkOp = () => {};
    if (api.forkSync) {
      const fStatus = el('span', { class: 'value' });
      const fCheckBtn = UI.button(I18n.t('Check upstream'), () => runForkOp('check'), 'small');
      const fSyncBtn = UI.button(I18n.t('Pull & update fork'), () => runForkOp('sync', { strategy: 'safe' }), 'small primary');
      const fMainRow = UI.row('Fork sync (Da3thVade3/Seam)', 'Pulls upstream TwinDesk updates and keeps your custom features on top', [fStatus, fSyncBtn, fCheckBtn], { literal: true });

      const fNote = UI.note('info', '');
      const fWarn = UI.note('warn', '');
      const fCopyBtn = UI.button(I18n.t('Copy AI review prompt'), async () => {
        if (!forkState || !forkState.reviewPrompt) return;
        await api.forkSync({ op: 'copyPrompt', text: forkState.reviewPrompt });
        fCopyBtn.textContent = I18n.t('Copied!');
        setTimeout(() => { fCopyBtn.textContent = I18n.t('Copy AI review prompt'); }, 2200);
      }, 'small primary');
      const fMineBtn = UI.button(I18n.t('Keep mine & sync'), () => runForkOp('sync', { strategy: 'keep-mine' }), 'small');
      const fTheirsBtn = UI.button(I18n.t('Use upstream & sync'), () => runForkOp('sync', { strategy: 'take-theirs' }), 'small');
      const fReviewRow = UI.row(I18n.t('Overlapping features detected'), I18n.t('Compare implementations before merging so you keep the better one'), [fCopyBtn, fMineBtn, fTheirsBtn]);
      fReviewRow.hidden = true;

      const fPatchBtn = UI.button(I18n.t('Apply JS patch'), () => runForkOp('applyLocal'), 'small');
      const fWinBtn = UI.button(I18n.t('Build Windows Pro'), () => runForkOp('build', { target: 'windows' }), 'small');
      const fAndBtn = UI.button(I18n.t('Build Android'), () => runForkOp('build', { target: 'android' }), 'small');
      const fPhoneBtn = UI.button(I18n.t('Update phones (ADB)'), () => runForkOp('updatePhones'), 'small');
      const fActBtn = UI.button(I18n.t('Actions ↗'), () => api.forkSync({ op: 'openActions', url: forkState && forkState.forkRepo ? `https://github.com/${forkState.forkRepo}/actions` : undefined }), 'small');
      const fToolsRow = UI.row(I18n.t('Deploy & build'), I18n.t('Hot-patch desktop JS, build installers on GitHub Actions, or update phones in place (keeps all settings)'), [fPatchBtn, fWinBtn, fAndBtn, fPhoneBtn, fActBtn]);

      forkCard = UI.card(I18n.t('Fork sync'), [fMainRow, fNote, fWarn, fReviewRow, fToolsRow], { cls: 'keep-on' });

      const paintFork = () => {
        const st = forkState;
        for (const b of [fCheckBtn, fSyncBtn, fMineBtn, fTheirsBtn, fPatchBtn, fWinBtn, fAndBtn, fPhoneBtn]) b.disabled = forkBusy;
        if (forkBusy) {
          fStatus.textContent = I18n.t('Working…');
          return;
        }
        if (!st) {
          fStatus.textContent = '';
          fSyncBtn.hidden = true;
          fReviewRow.hidden = true;
          fNote.set('');
          fWarn.set('');
          return;
        }
        if (st.forkRepo) fMainRow.querySelector('.row-title') && (fMainRow.querySelector('.row-title').textContent = `Fork sync (${st.forkRepo})`);
        if (!st.ok && st.status !== 'review_needed') {
          fStatus.textContent = I18n.t('Error');
          fWarn.set(st.error || 'Fork sync failed');
          fNote.set('');
          fSyncBtn.hidden = !(st.behind > 0);
          fReviewRow.hidden = !st.needsReview;
          return;
        }
        if (st.status === 'patching') {
          fStatus.textContent = I18n.t('Applying patch…');
          fNote.set(I18n.t('Approve the Windows UAC prompt to copy updated files and restart TwinDesk.'));
          fWarn.set('');
          return;
        }
        if (st.status === 'phones_updated') {
          fStatus.textContent = I18n.t('Phones updated');
          const names = (st.devices || []).map((d) => d.device).join(', ');
          fNote.set(`Updated ${names} in place with ${st.apk || 'latest APK'} — all pairings and settings kept.`);
          fWarn.set('');
          return;
        }
        if (st.started && st.started.length) {
          fStatus.textContent = I18n.t('Build started');
          fNote.set(I18n.t('Triggered GitHub Actions ({what}) for {tag}. Check progress in Actions.', { what: st.started.join(', '), tag: st.tag || '' }));
          fWarn.set('');
          return;
        }
        const verTag = st.latestTag || (st.upstreamVersion ? 'v' + st.upstreamVersion : 'upstream/main');
        if (st.status === 'synced') {
          fStatus.textContent = I18n.t('Synced ({tag})', { tag: st.mergedTag || verTag });
          const parts = [
            `Merged ${st.mergedCommits || 0} upstream commit(s) and ran ${(st.tests || []).length} test(s) cleanly.`,
            st.pushed ? `Pushed to ${st.forkRepo}.` : (st.pushError ? `Merged locally (push failed: ${st.pushError}).` : 'Merged locally.'),
            st.nativeChanged ? 'Native Windows/Android files changed — click Build Windows Pro / Build Android.' : 'Pure JS/CSS update — click Apply JS patch to update this app in 1 second.',
          ];
          fNote.set(parts.join(' '));
          fWarn.set('');
          fSyncBtn.hidden = true;
          fReviewRow.hidden = true;
          return;
        }
        if (st.behind === 0) {
          fStatus.textContent = I18n.t('Up to date ({tag})', { tag: verTag });
          fMainRow.setHint(`On ${st.branch || 'main'} (${st.headSha || ''}) · ${st.ahead || 0} custom fork commit(s) on top of ${st.upstreamRepo || 'InukaAsith/TwinDesk'}`);
          fSyncBtn.hidden = true;
          fReviewRow.hidden = true;
          fNote.set('');
          fWarn.set(st.dirty ? 'Local repository has uncommitted changes.' : '');
          return;
        }
        fStatus.textContent = I18n.t('{count} upstream update(s)', { count: st.behind });
        const summary = (st.commits || []).slice(0, 4).map((c) => `${c.sha} ${c.subject}`).join(' · ');
        fMainRow.setHint(`${verTag} available (${st.currentVersion || ''} → ${st.upstreamVersion || ''}). ${summary}`);
        fSyncBtn.hidden = false;
        if (st.needsReview) {
          const feats = (st.overlaps && st.overlaps.features ? st.overlaps.features : []).map((f) => `${f.name} (${f.files.join(', ')})`);
          const conf = st.conflicts && st.conflicts.length ? ` Direct merge conflicts: ${st.conflicts.join(', ')}.` : '';
          fWarn.set(`Upstream touches custom fork features: ${feats.join('; ') || 'see conflicts'}.${conf} Copy the AI review prompt to compare implementations and keep the best one, or pick a side below.`);
          fNote.set('');
          fReviewRow.hidden = false;
        } else {
          fWarn.set('');
          fNote.set(`Clean update — zero overlap with your custom fork features.${st.nativeChanged ? ' Includes native/Android changes (rebuild recommended after sync).' : ' JS/CSS only (can hot-patch locally after sync).'}`);
          fReviewRow.hidden = true;
        }
      };

      runForkOp = async (op, extra = {}) => {
        if (forkBusy) return;
        forkBusy = true;
        paintFork();
        try {
          const res = await api.forkSync({ op, ...extra });
          forkState = op === 'build' || op === 'applyLocal' || op === 'updatePhones' ? { ...(forkState || {}), ...res } : res;
        } catch (e) {
          forkState = { ...(forkState || {}), ok: false, error: String(e && e.message || e) };
        }
        forkBusy = false;
        paintFork();
      };
      window.TwinDeskForkSyncCheck = () => {
        if (forkCard) forkCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
        runForkOp('check');
      };
    }

    const pc = facts(I18n.t('This computer'), ['Computer name', 'System', 'Kernel', 'Processor', 'Memory', 'Architecture']);
    const build = facts(I18n.t('This app'), ['Version', 'Built for', 'Electron', 'Chromium', 'Node.js']);
    const thanksRow = UI.row(I18n.t('Thanks'), '');

    const editions = UI.editions ? UI.editions('win') : null; // About › Editions (shared/ui-editions.js)

    body.append(
      hero,
      UI.card(I18n.t('Updates'), [
        updRow,
        autoRow,
        instRow,
      ], { cls: 'keep-on' }),
      ...(forkCard ? [forkCard] : []),
      UI.card(I18n.t('Credits & Source'), [
        UI.row('Seam (this fork)', 'github.com/Da3thVade3/Seam', [link('GitHub', 'github')], { literal: true }),
        UI.row('Based on TwinDesk by Inuka Asith', 'Original project · github.com/InukaAsith/TwinDesk', [link('Upstream', 'upstream'), link(I18n.t('Portfolio'), 'portfolio')], { literal: true }),
        UI.row(I18n.t('All releases'), I18n.t('Downloads for Windows and Android'), [link(I18n.t('Releases'), 'releases')]),
        UI.row(I18n.t('Log files'), I18n.t('What Seam did and any crash, to attach to a bug report'), [link(I18n.t('Open log folder'), 'logs')]),
      ], { cls: 'keep-on' }),
      ...(editions ? [editions.card] : []),
      pc,
      build,
      UI.card(I18n.t('Licence'), [
        UI.row(I18n.t('GNU General Public License v3'), I18n.t('Free and open source. Copyright © 2026 inukaasith'), [link(I18n.t('Read'), 'licence')]),
        thanksRow,
        UI.row('Seam — Personal enhanced fork by Manan (based on TwinDesk by inukaasith)', '', [], { literal: true }),
      ], { cls: 'keep-on' }),
    );

    return (s) => {
      if (editions) editions.render(s);
      if (api.forkSync && !forkCheckedOnce) {
        forkCheckedOnce = true;
        runForkOp('check', { fetch: false }); // fast local status on open; click Check upstream to fetch
      }
      const a = s.about || { app: {}, pc: {} };
      nameEl.textContent = a.app.name || 'Seam';
      verEl.textContent = I18n.t('Version {version}', { version: a.app.version || s.version || '' });
      thanksRow.setHint(a.app.thanks || '');
      thanksRow.hidden = !a.app.thanks;
      pc.set({
        'Computer name': a.pc.host,
        System: a.pc.os,
        Kernel: a.pc.kernel,
        Processor: a.pc.cpu ? a.pc.cpu + (a.pc.cores ? I18n.t(' · {count} cores', { count: a.pc.cores }) : '') : '',
        Memory: a.pc.memory,
        Architecture: a.pc.arch,
      });
      build.set({ Version: a.app.version, 'Built for': a.app.arch, Electron: a.app.electron, Chromium: a.app.chrome, 'Node.js': a.app.node });
      const u = s.updates;
      // The Microsoft Store's copy: the Store updates it, nothing to check or install here.
      if (u && u.store) {
        for (const b of [updCheck, updNotes, updUnskip, updGet, updWeb, ...(updSync ? [updSync] : [])]) b.hidden = true;
        autoRow.hidden = true;
        instRow.hidden = true;
        updStatus.textContent = '';
        updRow.setHint(I18n.t('Version {version}. Updates come from the Microsoft Store', { version: u.current }));
      } else if (u) {
        updAuto.set(u.auto);
        updCheck.disabled = u.checking;
        updGet.hidden = !u.available;
        if (updSync) updSync.hidden = !u.available;
        updNotes.hidden = !u.available;
        updUnskip.hidden = !u.available || !u.skipped;
        updStatus.textContent = u.checking ? I18n.t('Checking…')
          : u.available
            ? I18n.t(u.skipped ? '{version} is available (skipped)' : '{version} is available', { version: u.latest })
            : u.checkedAt ? I18n.t('Up to date') : '';
        updRow.setHint(u.error ? I18n.t('Couldn’t check: {error}', { error: I18n.t(u.error) })
          : u.available ? I18n.t('You have {version}. {action}', { version: u.current, action: u.download ? I18n.t('Download {file}', { file: u.download.name }) : I18n.t('Opens the release page') })
            : u.noReleases ? I18n.t('Version {version}. No releases published yet', { version: u.current })
              : I18n.t('Version {version}{checked}', { version: u.current, checked: u.checkedAt ? I18n.t(' · checked {time}', { time: new Date(u.checkedAt).toLocaleTimeString(I18n.locale, { hour: 'numeric', minute: '2-digit' }) }) : '' }));
        // In place: Update downloads and installs; the row says how far it is.
        const busy = u.stage === 'downloading' || u.stage === 'installing';
        updGet.textContent = !u.canInstall ? I18n.t('Download')
          : u.stage === 'downloading' ? I18n.t('Downloading… {percent}%', { percent: Math.round((u.progress || 0) * 100) })
            : u.stage === 'installing' ? I18n.t('Installing…')
              : I18n.t('Install now');
        updGet.disabled = busy;
        updWeb.hidden = !u.available || !u.canInstall;
        instRow.hidden = !u.canInstall;
        updInstall.set(!!u.install);
        if (u.installError) updRow.setHint(I18n.t('Couldn’t update: {error}', { error: u.installError }));
        else if (u.canInstall && u.available && !u.error) updRow.setHint(I18n.t('You have {version}. Updates in place: no reinstall, your settings and permissions stay', { version: u.current }));
      }
    };
  },
});
