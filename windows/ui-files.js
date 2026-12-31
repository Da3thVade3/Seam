// Seam (fork of TwinDesk) — Copyright (C) 2026 inukaasith & Seam contributors. GPL-3.0, see LICENSE.
// Streamlined File Sharing tab: Send (drop zone + Choose…), Waiting to send, Recent,
// Copy/Paste file shortcuts, and Transfers (Edge drag, Encrypt, Copy received to clipboard).
'use strict';

UI.tab({
  id: 'files',
  order: 50,
  title: I18n.t('File Sharing'),
  icon: 'globe',
  heading: I18n.t('File Sharing'),
  color: 'linear-gradient(#64d2ff, #0a84ff)',
  desc: I18n.t('Send files and folders between your devices, copy/paste files, or drag across the screen edge.'),
  badge: (s) => (s.files.dropToMac || s.files.acceptFromMac ? 'on' : ''),
  build(body) {
    const { el, api } = UI;
    const sw = (label, set) => UI.switch(set, { label });

    // Send files: drop zone + Choose…
    const zoneText = el('div', { class: 'big', text: I18n.t('Drop files or folders here') });
    const zoneHint = el('div', { class: 'hint', text: '' });
    const zone = el('div', { class: 'dropzone' }, [el('div', {}, [zoneText, zoneHint])]);
    const sendBtn = UI.button(I18n.t('Choose…'), () => api.chooseSendFiles(sendIds()), 'small');
    const cancelSendBtn = UI.button(I18n.t('Cancel'), () => api.cancelDrop(), 'small');
    let pausing = '';
    const pauseSendBtn = UI.button(I18n.t('Pause'), () => pausing && api.pauseSend(pausing), 'small');
    const sendRow = UI.row(I18n.t('Send files'), '', [pauseSendBtn, cancelSendBtn, sendBtn], { literal: true });
    // Waiting to send (shared/ui-outbox.js): sent while away, paused, cut off.
    const outbox = UI.outboxCard ? UI.outboxCard(api) : null;
    const sendBar = el('div', { class: 'bar' }, [el('span')]);
    sendBar.hidden = true;
    sendRow.querySelector('.text').append(sendBar);
    let canSend = false;
    zone.ondragover = (e) => { e.preventDefault(); if (canSend) zone.classList.add('over'); };
    zone.ondragleave = () => zone.classList.remove('over');
    zone.ondrop = (e) => {
      e.preventDefault();
      zone.classList.remove('over');
      // As an array: a FileList reaches the preload as a plain object, which can't be iterated.
      if (canSend) api.sendFiles(api.pathsOf([...e.dataTransfer.files]), sendIds());
    };
    // Dropping anywhere else in the window must not open the file.
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => e.preventDefault());

    // Copy and paste files with shortcuts (enables Send/Receive automatically when turned on)
    const keysSw = sw(I18n.t('Copy and paste files'), (v) => api.setFiles(v ? { shortcuts: true, dropToMac: true, acceptFromMac: true } : { shortcuts: false }));
    const copyRec = UI.keyRecorder((v) => api.setFiles({ copyKeys: v }));
    const pasteRec = UI.keyRecorder((v) => api.setFiles({ pasteKeys: v }));
    const keysRow = UI.row(I18n.t('Copy and paste files'), '', [keysSw], { literal: true });
    const copyRow = UI.row(I18n.t('Copy'), '', [copyRec]);
    const pasteRow = UI.row(I18n.t('Paste'), '', [pasteRec], { literal: true });

    const edgeDrag = sw(I18n.t('Drag files across the screen edge'), (v) => api.setFiles(v ? { edgeDrag: true, dropToMac: true, acceptFromMac: true } : { edgeDrag: false }));
    const edgeRow = UI.row(I18n.t('Drag files across screen edge'), '', [edgeDrag]);
    // Unencrypted file transfers (shared/fastfile.js fxPlain): the switch is on while they're encrypted.
    const encrypt = sw(I18n.t('Encrypt file transfers'), (v) => api.setFiles({ plain: !v }));
    const encryptRow = UI.row(I18n.t('Encrypt file transfers'), '', [encrypt]);
    const clipSw = sw(I18n.t('Copy received files to clipboard'), (v) => api.setFiles({ clipReceived: v }));
    const clipRow = UI.row(I18n.t('Copy received files to clipboard'), '', [clipSw]);
    const cancelBtn = UI.button(I18n.t('Cancel'), () => api.cancelDrop(), 'small');
    const outRow = UI.row('', '', [cancelBtn], { literal: true });
    const inRow = UI.row('', '', [], { literal: true });

    // Multi-device pickers (Receive files from + Send to).
    const kept = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v === 'all' || Array.isArray(v) ? v : d; } catch (_) { return d; } };
    const keepIt = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) { /* this window only */ } };
    const meshDevs = (s) => (UI.meshDevices ? UI.meshDevices(s, 'files', { in: !!(s.files && s.files.acceptFromMac) }) : []);
    const recvPick = UI.pickRow ? UI.pickRow({
      label: I18n.t('Receive files from'), title: I18n.t('Receive files from'), devices: meshDevs,
      get: () => kept('td.pick.files.in', 'all'),
      save: (sel, s) => {
        keepIt('td.pick.files.in', sel);
        if (sel === 'all') api.setFiles({ acceptFromMac: true });
        for (const d of meshDevs(s)) { const want = sel === 'all' || sel.includes(d.id); if (d.in !== want) api.setConsent(d.id, 'files', 'in', want); }
      },
    }) : null;
    let sendSel = kept('td.pick.files.send', null);
    const sendPick = UI.pickRow ? UI.pickRow({
      label: I18n.t('Send to'), title: I18n.t('Send files to'), devices: meshDevs,
      get: (s) => sendSel || [((s.peers || []).find((p) => p.selected) || {}).id].filter(Boolean),
      save: (sel) => { sendSel = sel; keepIt('td.pick.files.send', sel); },
    }) : null;
    function sendIds() {
      if (!UI.inMesh || !UI.inMesh() || !lastFiles) return undefined;
      if (sendSel === 'all') return meshDevs(lastFiles).filter((d) => d.connected).map((d) => d.id);
      return Array.isArray(sendSel) ? sendSel : undefined;
    }
    let lastFiles = null;
    const meshCard = UI.card(I18n.t('Across devices'), [recvPick && recvPick.el].filter(Boolean), { cls: 'keep-on' });

    body.append(
      UI.card(I18n.t('Send'), [...(sendPick ? [sendPick.el] : []), sendRow, zone], { cls: 'keep-on' }),
      ...(outbox ? [outbox.card] : []),
      UI.card(I18n.t('Recent'), [outRow, inRow], { actions: [
        UI.button(I18n.t('Clear'), () => api.clearFiles(), 'small'),
      ] }),
      meshCard,
      UI.card(I18n.t('Shortcuts'), [keysRow, copyRow, pasteRow], { cls: 'keep-on' }),
      UI.card(I18n.t('Transfers'), [edgeRow, encryptRow, clipRow]),
    );

    const mb = (n) => (n / 1048576).toFixed(1) + ' MB';
    return (s) => {
      const f = s.files;
      const p = UI.peer(s);
      lastFiles = s;
      const inMesh = !!(UI.inMesh && UI.inMesh());
      meshCard.hidden = !inMesh || !recvPick;
      for (const r of [recvPick, sendPick]) if (r) r.render(s);
      if (outbox) outbox.update(f);
      clipSw.set(!!f.clipReceived);
      // Send files
      canSend = s.link.state === 'connected';
      const later = !canSend && f.outboxHours !== 0 && !!f.outboxPeer;
      zone.classList.toggle('off', !canSend && !later);
      zoneText.textContent = canSend ? I18n.t('Drop files or folders here') : later ? I18n.t('Drop files here: they go when {device} connects', { device: f.outboxPeer }) : I18n.t('Connect to send files');
      canSend = canSend || later;
      zoneHint.textContent = !canSend ? '' : p.phone ? I18n.t('They go to {device}’s Downloads', { device: p.the })
        : I18n.t('They go to {device}’s Downloads, or the folder chosen there for received files', { device: p.the });
      sendBtn.disabled = !canSend;
      const b = f.batch;
      sendBar.hidden = !b;
      cancelSendBtn.hidden = !b && !f.current;
      pausing = b && b.kind === 'send' && b.id ? b.id : '';
      pauseSendBtn.hidden = !pausing;
      if (b) sendBar.firstChild.style.width = Math.floor((100 * b.sent) / Math.max(1, b.bytes)) + '%';
      sendRow.setHint(b ? I18n.t(b.kind === 'paste' ? 'Pasting {file} to {device}{progress}' : 'Sending {file} to {device}{progress}', { file: b.name, device: p.the, progress: b.files > 1 ? I18n.t(' · {index} of {count}', { index: b.index + 1, count: b.files }) : '' }) : canSend ? I18n.t('To {device}', { device: p.the }) : '');
      // Shortcuts
      const ck = f.clip;
      keysSw.set(f.shortcuts);
      copyRec.set(f.copyKeys);
      pasteRec.set(f.pasteKeys);
      keysRow.setHint(ck.error ? I18n.t(ck.error) : I18n.t('Select files, press {copy}, then {paste} on {device}', { copy: UI.keysLabel(f.copyKeys), paste: UI.keysLabel(f.pasteKeys), device: p.the }));
      keysRow.hint.classList.toggle('bad', !!ck.error);
      copyRow.hidden = pasteRow.hidden = !f.shortcuts;
      pasteRow.setHint(ck.pasting ? I18n.t('Pasting…')
        : ck.incoming ? I18n.t('{device} copied {items} · press {keys}', { device: p.them, items: ck.incoming.name || I18n.t('{count} items', { count: ck.incoming.items }), keys: UI.keysLabel(f.pasteKeys) })
          : I18n.t('Into the app in front (a chat, a mail…), or the File Explorer folder in front, else the Desktop'));
      edgeDrag.set(f.edgeDrag);
      encrypt.set(f.plain !== true);
      encryptRow.setHint(f.plain === true ? I18n.t('Off: files cross the network unencrypted, so others on it can read them (changes are still caught). Turn it off on both computers; a phone follows its computer.') : I18n.t('Files are encrypted on the way, like everything else'));
      encryptRow.hint.classList.toggle('bad', f.plain === true);
      edgeRow.setHint(f.edgeDrag && f.macDrags === false ? I18n.t('Turned off on {name}')
        : f.edgeDrag ? I18n.t('Drag files off the screen edge from this laptop to your phone/tablet (Downloads/Seam) or between computers. For phone → laptop, use Phone Files or Share → Seam.')
          : '');

      cancelBtn.hidden = !f.current;
      if (f.current) {
        const c = f.current;
        outRow.label.textContent = I18n.t('Sending {file}{progress}', { file: c.name, progress: c.count > 1 ? I18n.t(' ({index} of {count})', { index: c.index + 1, count: c.count }) : '' });
        outRow.setHint(I18n.t('{sent} of {size}{waiting}', { sent: mb(c.sent), size: mb(c.size), waiting: f.queued ? I18n.t(' · {count} more waiting', { count: f.queued }) : '' }));
      } else {
        outRow.label.textContent = f.last ? I18n.t(f.last.ok ? 'Sent {file}' : 'Not sent: {file}', { file: f.last.name || '' }) : I18n.t('Nothing sent');
        outRow.setHint(f.last ? I18n.t(f.last.text, p) + ', ' + UI.ago(f.last.at) : '');
      }
      const inc = f.incoming;
      const dr = f.drag;
      if (dr.state) {
        inRow.label.textContent = I18n.t(dr.state === 'copying' ? 'Copying {file}' : 'Dragging {file}', { file: dr.name });
        inRow.setHint(dr.state === 'copying' ? '' : I18n.t('Esc cancels'));
        return;
      }
      if (dr.last && (!inc.last || dr.last.at > inc.last.at)) {
        inRow.label.textContent = dr.last.ok ? I18n.t('Received from {name}', { name: p.name }) : I18n.t('Not received');
        inRow.setHint(I18n.t(dr.last.text, p) + ', ' + UI.ago(dr.last.at));
        return;
      }
      inRow.label.textContent = inc.receiving ? I18n.t(inc.receiving === 1 ? 'Receiving {count} file from {name}' : 'Receiving {count} files from {name}', { count: inc.receiving, name: p.name })
        : inc.last ? I18n.t(inc.last.ok ? 'Received {file}' : 'Not received: {file}', { file: inc.last.name }) : I18n.t('Nothing received');
      inRow.setHint(inc.receiving ? '' : inc.last ? I18n.t(inc.last.text, p) + ', ' + UI.ago(inc.last.at) : '');
    };
  },
});
