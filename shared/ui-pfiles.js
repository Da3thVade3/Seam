// Seam (fork of TwinDesk) — Copyright (C) 2026 inukaasith & Seam contributors. GPL-3.0, see LICENSE.
// Unified Solid Explorer-style Phone Files page:
//   - Category pills: Photos, Videos, Documents, Downloads, Audio, and Folders (full storage tree)
//   - Live thumbnails for images & videos, extension badges for docs/archives/APKs
//   - Instant search filter + Grid/List view toggle
//   - Native OS drag-and-drop OUT to Desktop / File Explorer / any app for ANY file type
//   - Double-click to open directly on Windows, plus Save, Upload (drag-in), New folder, Rename, Delete
'use strict';

(() => {
  const tr = (text, vars) => window.I18n ? window.I18n.t(text, vars)
    : text.replace(/\{(\w+)\}/g, (m, k) => vars && Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m);

  const CATS = [
    { id: 'photos',    label: 'Photos',    defaultView: 'grid' },
    { id: 'videos',    label: 'Videos',    defaultView: 'grid' },
    { id: 'documents', label: 'Documents', defaultView: 'list' },
    { id: 'downloads', label: 'Downloads', defaultView: 'list' },
    { id: 'audio',     label: 'Audio',     defaultView: 'list' },
    { id: 'folders',   label: 'Folders',   defaultView: 'list' },
  ];

  const IMG_EXT = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'heic', 'heif', 'bmp', 'dng', 'avif']);
  const VID_EXT = new Set(['mp4', 'mkv', 'mov', 'webm', 'avi', '3gp', 'm4v', 'ts']);

  function extOf(name) {
    const m = /\.([A-Za-z0-9]{1,6})$/.exec(String(name || ''));
    return m ? m[1].toLowerCase() : '';
  }

  function kindOf(it) {
    if (it.kind) return it.kind;
    const e = extOf(it.name);
    if (IMG_EXT.has(e)) return 'image';
    if (VID_EXT.has(e)) return 'video';
    if (['mp3', 'm4a', 'flac', 'wav', 'ogg', 'opus', 'aac'].includes(e)) return 'audio';
    if (['zip', 'rar', '7z', 'tar', 'gz'].includes(e)) return 'archive';
    if (['apk', 'apks', 'xapk'].includes(e)) return 'apk';
    if (['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'md', 'csv', 'epub', 'json'].includes(e)) return 'doc';
    return 'file';
  }

  function hasThumb(it) {
    if (!it || it.dir) return false;
    const k = kindOf(it);
    return k === 'image' || k === 'video';
  }

  UI.tab({
    id: 'pfiles',
    group: 'Phone',
    order: 7,
    title: tr('Phone Files'),
    icon: 'folder',
    color: 'linear-gradient(#64d2ff, #0a84ff)',
    desc: tr('Browse Photos, Videos, Documents, Downloads, Audio, or Folders — drag any file straight onto your desktop.'),
    for: ['android', 'ios'],
    wifiOnly: true,
    master: { get: (s) => !!(s.hub && s.hub.files), set: (v) => UI.api.hub({ do: 'set', what: 'files', on: v }) },
    badge: (s) => (s.hub && s.hub.files ? 'on' : ''),
    build(body, page) {
      const { el, api } = UI;
      const top = UI.hubTop('files');
      const canDragOut = typeof api.dragFile === 'function';

      let activeCat = 'photos'; // photos | videos | documents | downloads | audio | folders
      let viewMode = 'grid'; // grid | list
      let query = '';
      let cwd = '';
      let items = []; // {name, path, dir, size, at, n?, kind?, folder?, dur?}
      let hidden = false;
      let asking = '';
      const chosen = new Set(); // full relative paths
      let anchor = '';
      let confirmDelete = false;
      let renaming = ''; // full relative path being renamed
      let refs = 0;

      // Thumbnail & drag-out/clipboard caches (keyed by relative storage path)
      const thumbs = new Map(); // path -> data URL ('' = requested)
      const staged = new Set(); // paths ready for instant synchronous drag or Ctrl+C copy
      const staging = new Set(); // paths currently being buffered from phone
      const pendingOpen = new Set(); // paths user double-clicked while buffering
      const pendingCopy = new Set(); // paths user clicked Copy / Ctrl+C on while buffering
      const isMounted = () => !!(UI.state && UI.state.mount && UI.state.mount.mounted);

      // 1. Category pill bar (Solid Explorer-style)
      const catBtns = new Map();
      const catBar = el('div', { class: 'pfiles-cats', attrs: { role: 'tablist', 'aria-label': tr('Categories') } });
      for (const c of CATS) {
        const b = el('button', {
          class: 'pfiles-cat' + (c.id === activeCat ? ' active' : ''),
          text: tr(c.label),
          attrs: { type: 'button', role: 'tab', 'aria-selected': String(c.id === activeCat), 'data-cat': c.id },
        });
        b.onclick = () => selectCat(c.id);
        catBtns.set(c.id, b);
        catBar.append(b);
      }

      // 2. Search + view toggle + actions bar
      const searchInput = el('input', {
        class: 'hub-input pfiles-search',
        type: 'search',
        attrs: { placeholder: tr('Search files in this view…'), 'aria-label': tr('Search phone files'), spellcheck: 'false' },
      });
      searchInput.oninput = () => {
        query = searchInput.value.trim().toLowerCase();
        paint();
      };
      const viewBtn = UI.button(tr('List'), () => {
        viewMode = viewMode === 'grid' ? 'list' : 'grid';
        paint();
      }, 'small');
      const refreshBtn = UI.button(tr('Refresh'), () => loadCurrent(), 'small');
      const uploadBtn = UI.button(tr('Upload…'), () => api.hub({ do: 'upload', path: activeCat === 'downloads' ? 'Download' : cwd }), 'small primary');
      const gear = UI.gearButton(() => showSettings(true));
      const toolsBar = el('div', { class: 'pfiles-tools' }, [searchInput, viewBtn, refreshBtn, uploadBtn, gear]);

      // 3. Folders-only breadcrumbs & folder actions
      const crumbs = el('div', { class: 'hub-crumbs', attrs: { 'data-literal': '' } });
      const upBtn = UI.button('‹', () => cwd && openFolder(cwd.split('/').slice(0, -1).join('/')), 'small');
      upBtn.title = tr('Up');
      const hiddenBtn = UI.button(tr('Hidden'), () => { hidden = !hidden; hiddenBtn.classList.toggle('on', hidden); openFolder(cwd); }, 'small');
      hiddenBtn.title = tr('Show files whose names start with a dot');
      const mkdirBtn = UI.button(tr('New Folder'), () => { newRow.hidden = false; newName.value = tr('New Folder'); newName.select(); newName.focus(); }, 'small');
      const folderBar = el('div', { class: 'hub-media-bar', hidden: true }, [upBtn, crumbs, el('span', { class: 'hub-grow' }), hiddenBtn, mkdirBtn]);

      // 4. Selection bar
      const selText = el('span', { class: 'hint' });
      const copySelBtn = UI.button(tr('Copy'), () => copyPaths([...chosen]), 'small primary');
      const saveBtn = UI.button(tr('Save'), () => save([...chosen]), 'small');
      const renameBtn = UI.button(tr('Rename'), () => { renaming = [...chosen][0]; paint(); }, 'small');
      const deleteBtn = UI.button(tr('Delete'), () => {
        if (!confirmDelete) { confirmDelete = true; return paint(); }
        act({ a: 'delete', path: activeCat === 'folders' ? cwd : '', paths: [...chosen] });
        chosen.clear();
        confirmDelete = false;
        paint();
      }, 'small');
      const allBtn = UI.button(tr('All'), () => chooseAll(), 'small');
      const clearBtn = UI.button(tr('Done'), () => { chosen.clear(); confirmDelete = false; paint(); }, 'small');
      const folderRow = UI.saveFolderRow();
      const selBar = el('div', { class: 'hub-media-bar hub-fs-sel', hidden: true }, [selText, el('span', { class: 'hub-grow' }), copySelBtn, saveBtn, renameBtn, deleteBtn, allBtn, clearBtn]);

      // 5. New folder row
      const newName = el('input', { class: 'hub-input hub-grow', type: 'text', attrs: { 'aria-label': tr('Folder name'), maxlength: '255' } });
      const newRow = el('div', { class: 'hub-media-bar hub-fs-new', hidden: true }, [UI.icon('folder', 'hub-fs-ico'), newName,
        UI.button(tr('Create'), () => mkdir(), 'small primary'), UI.button(tr('Cancel'), () => { newRow.hidden = true; }, 'small')]);
      newName.addEventListener('keydown', (e) => { if (e.key === 'Enter') mkdir(); else if (e.key === 'Escape') newRow.hidden = true; });

      // 6. Content area (Grid or List) + Status
      const contentBox = el('div', { class: 'hub-list hub-fs-list' });
      const status = el('div', { class: 'hint hub-fs-status', attrs: { 'data-literal': '' } });
      const listCard = UI.card('', [contentBox]);
      const wrap = el('div', { class: 'hub-fs' }, [catBar, toolsBar, folderBar, selBar, newRow, listCard, status]);

      // Settings panel (Download location + Shared folders)
      const fm = navigator.platform.startsWith('Mac') ? 'Finder' : navigator.platform.startsWith('Win') ? tr('Explorer') : tr('the file manager');
      const openBtn = UI.button(tr('Open'), () => api.hub({ do: 'share', a: 'open' }), 'small primary');
      const ejectBtn = UI.button(tr('Eject'), () => api.hub({ do: 'share', a: 'unmount' }), 'small');
      const autoSw = UI.switch((v) => api.hub({ do: 'share', a: 'auto', on: v }), { label: tr('Open the phone’s shared folder when it shares one') });
      const phoneRow = UI.row(tr('The phone’s shared folder'), '', [openBtn, ejectBtn, autoSw], { literal: true });
      const chooseBtn = UI.button(tr('Choose…'), () => api.hub({ do: 'share', a: 'choose' }), 'small');
      const defaultBtn = UI.button(tr('Default'), () => api.hub({ do: 'share', a: 'default' }), 'small');
      const serveSw = UI.switch((v) => api.hub({ do: 'share', a: 'serve', on: v }), { label: tr('Share a folder with the phone') });
      const mineRow = UI.row(tr('Share a folder with the phone'), '', [chooseBtn, defaultBtn, serveSw], { literal: true });
      const shareCard = UI.card(tr('Shared folders'), [phoneRow, mineRow]);
      const saveCard = UI.card(tr('Saving'), [folderRow]);

      const importRow = UI.row('', tr('Choose files on the phone, then Import. They go into this folder.'), [UI.button(tr('Cancel'), () => api.importCancel && api.importCancel(), 'small')]);
      importRow.label.setAttribute('data-literal', '');
      const importCard = UI.card('', [importRow], { cls: 'import-card' });
      importCard.hidden = true;
      let importTo = null;

      const main = el('div', { class: 'gear-main' }, [top.el, importCard, wrap]);
      const settings = el('div', { class: 'gear-settings', hidden: true }, [el('div', { class: 'feed-back' }, [UI.button(tr('Back'), () => showSettings(false), 'small')]), saveCard, shareCard]);
      function showSettings(on) { settings.hidden = !on; main.hidden = on; }
      body.append(main, settings);

      const tilde = (p) => String(p || '').replace(/^(\/Users\/[^/]+|\/home\/[^/]+|[A-Z]:\\Users\\[^\\]+)/, '~');
      function renderShare(s) {
        const sh = s.hub && s.hub.share;
        shareCard.hidden = !sh;
        if (shareCard.hidden) return;
        const ph = UI.phoneName(s);
        const p = sh.phone;
        phoneRow.label.textContent = tr('{phone}’s shared folder', { phone: ph });
        autoSw.set(p.auto);
        openBtn.hidden = !p.offered;
        openBtn.disabled = !!p.busy;
        openBtn.textContent = p.mounted ? tr('Show in {manager}', { manager: fm === tr('the file manager') ? tr('Files') : tr(fm) }) : tr('Open');
        ejectBtn.hidden = !p.mounted;
        phoneRow.setHint(tr(p.message || '') || (p.busy === 'mounting' ? tr('Opening…') : p.busy === 'wifi' ? tr('Connecting with Wi-Fi Direct…')
          : p.wifi ? tr('“{folder}”: Open connects with Wi-Fi Direct and shows it in {manager}', { folder: p.name, manager: tr(fm) })
          : !p.offered ? tr('None shared: on {phone}, Seam › File access › Share a folder', { phone: ph })
            : p.mounted ? tr(fm === 'Finder' ? '“{folder}”, in {manager} under Locations' : '“{folder}”, in {manager}', { folder: p.name, manager: tr(fm) }) : tr('“{folder}”: Open shows it in {manager}', { folder: p.name, manager: tr(fm) })));
        phoneRow.hint.classList.toggle('bad', !!p.message);
        const m = sh.mine;
        mineRow.label.textContent = tr('Share a folder with {phone}', { phone: ph });
        serveSw.set(m.on);
        mineRow.setHint(m.error ? tr('Couldn’t share: {error}', { error: m.error }) : m.on ? tr(UI.onBle(s) ? '{folder}: in {phone}’s Files app and file pickers, over Wi-Fi Direct (Open on the phone connects it)' : '{folder}: in {phone}’s Files app and file pickers', { folder: tilde(m.folder), phone: ph }) : tilde(m.folder));
        mineRow.hint.classList.toggle('bad', !!m.error);
      }

      const pathOf = (it) => (it.path || (cwd ? `${cwd}/${it.name}` : it.name));
      const ref = () => `fs${++refs}`;
      const act = (m) => UI.hubAsk({ t: 'fs.do', ref: ref(), ...m });

      function selectCat(catId) {
        if (activeCat === catId && items.length) return;
        activeCat = catId;
        const def = CATS.find((c) => c.id === catId);
        if (def) viewMode = def.defaultView;
        for (const [id, b] of catBtns) {
          b.classList.toggle('active', id === activeCat);
          b.setAttribute('aria-selected', String(id === activeCat));
        }
        chosen.clear();
        anchor = '';
        confirmDelete = false;
        renaming = '';
        newRow.hidden = true;
        loadCurrent();
      }

      function loadCurrent() {
        if (activeCat === 'folders') return openFolder(cwd);
        asking = 'cat:' + activeCat;
        items = [];
        UI.hubAsk({ t: 'fs.cat', cat: activeCat, n: 400 });
        paint();
      }

      function openFolder(path) {
        activeCat = 'folders';
        for (const [id, b] of catBtns) {
          b.classList.toggle('active', id === 'folders');
          b.setAttribute('aria-selected', String(id === 'folders'));
        }
        cwd = path;
        asking = 'dir:' + path;
        chosen.clear();
        anchor = '';
        confirmDelete = false;
        renaming = '';
        newRow.hidden = true;
        UI.hubAsk({ t: 'fs.list', path, hidden });
        paint();
      }

      function mkdir() {
        const name = newName.value.trim();
        if (!name || /[/\\]/.test(name)) return newName.focus();
        act({ a: 'mkdir', path: cwd, name });
        newRow.hidden = true;
      }

      function save(paths) {
        if (!paths.length) return;
        UI.hubAsk({ t: 'fs.save', paths });
        const first = paths[0].split('/').pop();
        status.textContent = tr(paths.length === 1 ? 'Saving {file} to {me}’s {folder}…' : 'Saving {count} items to {me}’s {folder}…', { file: first, count: paths.length, me: UI.fill('{me}'), folder: UI.receivedName(UI.state) });
        chosen.clear();
        paint();
      }

      function requestStage(it) {
        const p = pathOf(it);
        if (!canDragOut || !p || it.dir || isMounted() || staged.has(p) || staging.has(p) || UI.onBle(UI.state)) return;
        if ((it.size || 0) > 10 * 1024 * 1024) return;
        staging.add(p);
        UI.hubAsk({ t: 'fs.stage', path: p });
      }

      async function copyPaths(paths) {
        const fileItems = paths.map((p) => items.find((x) => pathOf(x) === p)).filter((x) => x && !x.dir);
        if (!fileItems.length) return;
        const ready = [];
        for (const it of fileItems) {
          const p = pathOf(it);
          if (isMounted() || staged.has(p)) {
            ready.push(p);
          } else if ((it.size || 0) <= 10 * 1024 * 1024) {
            pendingCopy.add(p);
            requestStage(it);
          } else {
            status.textContent = tr('{file} is over 10 MB — turn on Mount to drag or paste large files with zero download.', { file: it.name });
          }
        }
        if (ready.length) {
          const ok = await api.hub({ do: 'copyFile', paths: ready });
          status.textContent = ok
            ? tr(ready.length === 1 ? 'Copied {file} — press Ctrl+V in Gmail, email, chat, or Desktop' : 'Copied {count} files — press Ctrl+V in any app', { file: ready[0].split('/').pop(), count: ready.length })
            : tr('Couldn’t copy to clipboard');
        } else if (pendingCopy.size) {
          status.textContent = tr('Copying {file} to clipboard…', { file: fileItems[0].name });
        }
      }

      function openFile(it) {
        const p = pathOf(it);
        if (!p || it.dir) return;
        if (isMounted() || staged.has(p)) {
          api.hub({ do: 'openStaged', path: p });
          return;
        }
        if ((it.size || 0) > 10 * 1024 * 1024) {
          status.textContent = tr('{file} is over 10 MB — turn on Mount to open/drag large files directly, or click Save.', { file: it.name });
          return;
        }
        pendingOpen.add(p);
        requestStage(it);
        status.textContent = tr('Opening {file}…', { file: it.name });
      }

      function attachDragOut(node, it) {
        if (!canDragOut || it.dir) return;
        const p = pathOf(it);
        node.draggable = true;
        node.dataset.path = p;
        if (isMounted() || staged.has(p)) node.classList.add('staged');
        node.addEventListener('mouseenter', () => {
          if (!isMounted() && !staged.has(p)) requestStage(it);
        });
        node.addEventListener('pointerdown', (e) => {
          if (e.button === 0 && !isMounted() && !staged.has(p)) requestStage(it);
        });
        node.addEventListener('dragstart', (e) => {
          e.preventDefault();
          if (isMounted() || staged.has(p)) {
            api.dragFile({ path: p, name: it.name, thumb: thumbs.get(p) || '' });
            return;
          }
          if ((it.size || 0) > 10 * 1024 * 1024) {
            status.textContent = tr('{file} is over 10 MB — turn on Mount in Photos & Files to drag large files with zero download.', { file: it.name });
            return;
          }
          requestStage(it);
          status.textContent = tr('Ready in a split second — drag {file} again (nothing is saved to Downloads).', { file: it.name });
        });
      }

      function filtered() {
        if (!query) return items;
        return items.filter((it) => {
          const hay = `${it.name} ${it.folder || ''}`.toLowerCase();
          return hay.includes(query);
        });
      }

      function choose(p, on, shift) {
        const vis = filtered();
        const a = shift && anchor ? vis.findIndex((x) => pathOf(x) === anchor) : -1;
        const b = vis.findIndex((x) => pathOf(x) === p);
        const list = a >= 0 && b >= 0 ? vis.slice(Math.min(a, b), Math.max(a, b) + 1).map(pathOf) : [p];
        for (const x of list) if (on) chosen.add(x); else chosen.delete(x);
        anchor = p;
        confirmDelete = false;
        paint();
      }

      function chooseAll() {
        for (const x of filtered()) chosen.add(pathOf(x));
        confirmDelete = false;
        paint();
      }

      document.addEventListener('keydown', (e) => {
        if (page.hidden || !(e.ctrlKey || e.metaKey) || e.target.closest('input,textarea,[contenteditable]')) return;
        const k = e.key.toLowerCase();
        if (k === 'a' && items.length) {
          e.preventDefault();
          chooseAll();
        } else if (k === 'c' && chosen.size) {
          e.preventDefault();
          copyPaths([...chosen]);
        }
      });

      function requestVisibleThumbs(vis) {
        if (UI.onBle(UI.state)) return;
        const want = [];
        for (const it of vis) {
          if (!hasThumb(it)) continue;
          const p = pathOf(it);
          if (!thumbs.has(p)) {
            thumbs.set(p, '');
            want.push(p);
          }
          if (want.length >= 60) break;
        }
        if (want.length) UI.hubAsk({ t: 'fs.thumb', paths: want });
      }

      function extBadge(it) {
        const k = kindOf(it);
        const ext = (extOf(it.name) || k).toUpperCase().slice(0, 5);
        return el('span', { class: `pfiles-ext ${k}`, text: ext });
      }

      function buildCard(it) {
        const p = pathOf(it);
        const thumbBox = el('div', { class: 'pfiles-thumb' });
        if (it.dir) {
          thumbBox.append(UI.icon('folder', 'hub-fs-ico dir'));
        } else if (hasThumb(it)) {
          const img = el('img', { alt: '', draggable: false });
          if (thumbs.get(p)) img.src = thumbs.get(p);
          thumbBox.append(img);
          if (!thumbs.get(p)) thumbBox.append(extBadge(it));
        } else {
          thumbBox.append(extBadge(it));
        }
        if (it.dur) thumbBox.append(el('span', { class: 'hub-dur', text: UI.duration(it.dur / 1000) }));
        if (!it.dir) thumbBox.append(el('span', { class: 'pfiles-drag-dot', attrs: { title: tr('Ready to drag onto Desktop or any app') } }));

        const chk = el('input', { type: 'checkbox', class: 'pfiles-card-chk', attrs: { 'aria-label': tr('Choose {file}', { file: it.name }) } });
        chk.checked = chosen.has(p);
        chk.onclick = (e) => { e.stopPropagation(); choose(p, chk.checked, e.shiftKey); };

        const sub = it.dir
          ? (it.n != null ? tr(it.n === 1 ? '{count} item' : '{count} items', { count: it.n }) : tr('Folder'))
          : [UI.bytes(it.size || 0), it.folder || ''].filter(Boolean).join(' · ');

        const card = el('div', {
          class: 'pfiles-card' + (chosen.has(p) ? ' chosen' : '') + (staged.has(p) ? ' staged' : ''),
          attrs: { 'data-literal': '', title: `${it.name}${it.folder ? '\n' + it.folder : ''}\n${tr('Drag onto Desktop or double-click to open')}` },
        }, [chk, thumbBox, el('div', { class: 'pfiles-meta' }, [
          el('div', { class: 'pfiles-name', text: it.name }),
          el('div', { class: 'pfiles-sub', text: sub }),
        ])]);

        attachDragOut(card, it);
        card.onclick = (e) => {
          if (it.dir) return openFolder(p);
          if (e.ctrlKey || e.metaKey || e.shiftKey || chosen.size) return choose(p, !chosen.has(p), e.shiftKey);
          openFile(it);
        };
        return card;
      }

      function buildRow(it) {
        const p = pathOf(it);
        const check = el('input', { type: 'checkbox', class: 'hub-fs-check', attrs: { 'data-literal': '', 'aria-label': tr('Choose {file}', { file: it.name }) } });
        check.checked = chosen.has(p);
        check.onclick = (e) => { e.stopPropagation(); choose(p, check.checked, e.shiftKey); };
        const when = it.at ? UI.clock(it.at) : '';
        const hint = it.dir
          ? [it.n != null ? tr(it.n === 1 ? '{count} item' : '{count} items', { count: it.n }) : tr('Folder'), when]
          : [UI.bytes(it.size || 0), it.dur ? UI.duration(it.dur / 1000) : '', it.folder && activeCat !== 'folders' ? it.folder : '', when];
        let r;
        if (renaming === p) {
          const input = el('input', { class: 'hub-input hub-grow', type: 'text', value: it.name, attrs: { 'aria-label': tr('New name'), maxlength: '255' } });
          const done = (ok) => {
            const name = input.value.trim();
            renaming = '';
            if (ok && name && name !== it.name && !/[/\\]/.test(name)) { act({ a: 'rename', path: p, name }); chosen.clear(); }
            paint();
          };
          input.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(true); else if (e.key === 'Escape') done(false); });
          r = UI.row('', '', [UI.button(tr('Rename'), () => done(true), 'small primary'), UI.button(tr('Cancel'), () => done(false), 'small')]);
          r.querySelector('.text').replaceChildren(input);
          setTimeout(() => {
            input.focus();
            input.setSelectionRange(0, it.dir ? it.name.length : it.name.replace(/\.[^.]*$/, '').length || it.name.length);
          });
        } else {
          const copyBtn = UI.button(tr('Copy'), (e) => { if (e) e.stopPropagation(); copyPaths([p]); }, 'small');
          copyBtn.title = tr('Copy file to clipboard — press Ctrl+V to paste into Gmail, chat, or Desktop');
          r = UI.row(it.name, hint.filter(Boolean).join(' · '), it.dir ? [el('span', { class: 'chev', text: '›' })] : [copyBtn], {
            literal: true,
            onClick: (e) => (it.dir ? openFolder(p) : choose(p, !chosen.has(p), !!(e && e.shiftKey))),
          });
          if (!it.dir) r.ondblclick = () => openFile(it);
        }
        if (renaming !== p) { r.label.textContent = it.name; delete r.label.dataset.peer; }
        r.classList.add('hub-fs-row');
        r.classList.toggle('chosen', chosen.has(p));
        r.classList.toggle('staged', staged.has(p));
        let lead;
        if (it.dir) {
          lead = UI.icon('folder', 'hub-fs-ico dir');
        } else if (hasThumb(it) && thumbs.get(p)) {
          lead = el('span', { class: 'pfiles-row-thumb' }, [el('img', { src: thumbs.get(p), alt: '', draggable: false })]);
        } else {
          lead = el('span', { class: 'pfiles-row-thumb' }, [extBadge(it)]);
        }
        r.prepend(check, lead);
        attachDragOut(r, it);
        return r;
      }

      function paint() {
        const isFolders = activeCat === 'folders';
        folderBar.hidden = !isFolders;
        viewBtn.textContent = viewMode === 'grid' ? tr('List view') : tr('Grid view');

        if (isFolders) {
          const parts = cwd ? cwd.split('/') : [];
          crumbs.replaceChildren(...[{ label: tr('Storage'), path: '' }].concat(parts.map((p, i) => ({ label: p, path: parts.slice(0, i + 1).join('/') })))
            .flatMap((c, i, all) => {
              const b = el('button', { class: 'hub-crumb', text: c.label });
              b.disabled = i === all.length - 1;
              b.onclick = () => openFolder(c.path);
              return i ? [el('span', { class: 'hub-crumb-sep', text: '›' }), b] : [b];
            }));
          upBtn.disabled = !cwd;
        }

        const vis = filtered();
        contentBox.className = viewMode === 'grid' ? 'pfiles-grid' : 'hub-list hub-fs-list';
        if (!vis.length) {
          contentBox.replaceChildren(el('div', { class: 'hub-empty', text: asking ? tr('Loading…') : query ? tr('No matching files') : tr('No files here yet') }));
        } else {
          contentBox.replaceChildren(...vis.map((it) => (viewMode === 'grid' ? buildCard(it) : buildRow(it))));
          requestVisibleThumbs(vis);
        }

        selBar.hidden = !chosen.size;
        selText.textContent = tr('{count} chosen', { count: chosen.size });
        saveBtn.setAttribute('data-literal', '');
        deleteBtn.setAttribute('data-literal', '');
        folderRow.hidden = !!importTo;
        folderRow.update(UI.state);
        saveBtn.textContent = importTo ? tr('Import to {folder}', { folder: importTo.name }) : tr('Save to {me}', { me: UI.fill('{me}') });
        renameBtn.hidden = chosen.size !== 1;
        deleteBtn.textContent = confirmDelete ? tr(chosen.size === 1 ? 'Delete {file}?' : 'Delete {count} items?', { file: [...chosen][0].split('/').pop(), count: chosen.size }) : tr('Delete');
        deleteBtn.classList.toggle('danger', confirmDelete);
      }

      const fmtSpace = (m) => {
        if (!m || !m.total) return '';
        const gb = (n) => `${(n / 1e9).toFixed(n >= 1e11 ? 0 : 1)} GB`;
        return tr('{free} free of {total} · Drag onto any app or click Copy (Ctrl+C) to paste into emails/chats — nothing saved to Downloads', { free: gb(m.free || 0), total: gb(m.total) });
      };

      UI.hubOn('fs.cat', (m) => {
        if (activeCat !== m.cat) return;
        asking = '';
        if (m.error) {
          items = [];
          status.textContent = tr(m.error);
        } else {
          items = (m.items || []).filter((x) => x && typeof x.name === 'string' && x.name);
          for (const p of [...chosen]) if (!items.some((x) => pathOf(x) === p)) chosen.delete(p);
          status.textContent = fmtSpace(m);
        }
        paint();
      });

      UI.hubOn('fs.list', (m) => {
        if (activeCat !== 'folders' || (m.path || '') !== cwd) return;
        asking = '';
        if (m.error) {
          items = [];
          status.textContent = tr(m.error);
        } else {
          items = (m.items || []).filter((x) => x && typeof x.name === 'string' && x.name)
            .sort((a, b) => (b.dir - a.dir) || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
          for (const p of [...chosen]) if (!items.some((x) => pathOf(x) === p)) chosen.delete(p);
          status.textContent = fmtSpace(m);
        }
        paint();
      });

      UI.hubOn('fs.thumb', (m) => {
        if (!m || !m.path) return;
        if (!m.data) return;
        thumbs.set(m.path, m.data);
        // Patch matching rendered node in-place without full re-render
        const node = contentBox.querySelector(`[data-path="${CSS.escape(m.path)}"]`);
        if (!node) return;
        const img = node.querySelector('.pfiles-thumb img');
        if (img) {
          img.src = m.data;
          const badge = node.querySelector('.pfiles-thumb .pfiles-ext');
          if (badge) badge.remove();
        } else {
          const rThumb = node.querySelector('.pfiles-row-thumb');
          if (rThumb) rThumb.replaceChildren(el('img', { src: m.data, alt: '', draggable: false }));
        }
      });

      UI.hubOn('fs.stage', (m) => {
        if (!m || !m.path) return;
        staging.delete(m.path);
        if (m.ok) {
          staged.add(m.path);
          const node = contentBox.querySelector(`[data-path="${CSS.escape(m.path)}"]`);
          if (node) node.classList.add('staged');
          if (pendingOpen.delete(m.path)) api.hub({ do: 'openStaged', path: m.path });
          if (pendingCopy.delete(m.path)) {
            api.hub({ do: 'copyFile', paths: [m.path] }).then((ok) => {
              if (ok) status.textContent = tr('Copied {file} — press Ctrl+V in Gmail, email, chat, or Desktop', { file: m.name || m.path.split('/').pop() });
            });
          }
        } else {
          pendingOpen.delete(m.path);
          pendingCopy.delete(m.path);
          if (m.error) status.textContent = tr(m.error);
        }
      });

      UI.hubOn('fs.done', (m) => {
        if (!m.ok) status.textContent = tr(m.error || 'That didn’t work');
        loadCurrent();
      });

      // Drag files IN from Windows to upload to phone (current folder, or Download in category views)
      wrap.addEventListener('dragover', (e) => {
        if (!UI.hubReady(UI.state, 'files') || !e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        wrap.classList.add('over');
      });
      wrap.addEventListener('dragleave', (e) => { if (!wrap.contains(e.relatedTarget)) wrap.classList.remove('over'); });
      wrap.addEventListener('drop', (e) => {
        wrap.classList.remove('over');
        if (!UI.hubReady(UI.state, 'files')) return;
        e.preventDefault();
        const paths = api.pathsOf ? api.pathsOf([...e.dataTransfer.files]) : [];
        if (paths.length) {
          const dest = activeCat === 'folders' ? cwd : 'Download';
          api.hub({ do: 'upload', path: dest, paths });
          status.textContent = tr(paths.length === 1 ? 'Sending a file to {folder}…' : 'Sending {count} items to {folder}…', { count: paths.length, folder: dest || tr('Storage') });
        }
      });

      // Allow Home › Photos shortcut to jump directly into a specific category
      window.addEventListener('seam-pfiles-cat', (e) => {
        if (e && typeof e.detail === 'string' && CATS.some((c) => c.id === e.detail)) selectCat(e.detail);
      });

      let loaded = false;
      UI.onShown(page, (shown) => {
        if (shown && UI.hubReady(UI.state, 'files') && !UI.onBle(UI.state) && !loaded) {
          loaded = true;
          loadCurrent();
        }
      });
      paint();

      UI.onDeviceChange(() => {
        cwd = '';
        items = [];
        chosen.clear();
        thumbs.clear();
        staged.clear();
        staging.clear();
        pendingOpen.clear();
        pendingCopy.clear();
        loaded = false;
        paint();
        if (!page.hidden && UI.hubReady(UI.state, 'files') && !UI.onBle(UI.state)) {
          loaded = true;
          loadCurrent();
        }
      });

      return (s) => {
        top.render(s);
        renderShare(s);
        const imp = (s.files && s.files.importTo) || null;
        importCard.hidden = !imp;
        if (imp && !importTo) showSettings(false);
        if (imp) {
          importRow.label.textContent = tr(imp.why === 'capture' ? 'Capturing into {folder}' : 'Importing into {folder}', { folder: imp.name });
          importRow.setHint(imp.why === 'capture' ? tr('Take a photo on {phone} — it goes into this folder.', { phone: UI.phoneName(s) }) : tr('Choose files on {phone}, then Import. They go into this folder.', { phone: UI.phoneName(s) }));
        }
        if (Boolean(imp) !== Boolean(importTo) || (imp && importTo && imp.name !== importTo.name)) { importTo = imp; paint(); }
        const ready = UI.hubReady(s, 'files');
        wrap.hidden = !ready;
        if (!ready) { loaded = false; return; }
        if (!page.hidden && !UI.onBle(s) && !loaded) { loaded = true; loadCurrent(); }
      };
    },
  });
})();
