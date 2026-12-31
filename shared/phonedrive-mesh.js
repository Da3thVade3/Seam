// Seam — Multi-device PhoneDrive manager (shared/phonedrive-mesh.js).
// Manages an independent PhoneDrive (WebDAV + Windows drive letter) per connected Android device
// so you can mount e.g. Galaxy S24 (Z:) and Galaxy Tab S6 Lite (Y:) simultaneously in Explorer.
'use strict';

const { EventEmitter } = require('events');

class PhoneDriveMesh extends EventEmitter {
  constructor({ PhoneDrive, adb, phones }) {
    super();
    this.PhoneDrive = PhoneDrive;
    this.adb = adb;
    this.phones = phones;
    this.drives = new Map(); // deviceId -> PhoneDrive
  }

  _unit(id) {
    if (!this.phones) return null;
    if (id && typeof this.phones.unit === 'function') return this.phones.unit(id);
    return this.phones.active || null;
  }

  _driveFor(id, create = true) {
    const u = this._unit(id);
    const uid = (u && (u.id || (u.link && u.link.current && u.link.current.deviceId))) || '';
    if (!u || !uid) return null;
    let d = this.drives.get(uid);
    if (!d && create) {
      d = new this.PhoneDrive({ adb: this.adb, bridge: u.bridge, phone: u.phone });
      d.on('change', () => this.emit('change'));
      this.drives.set(uid, d);
    }
    return d || null;
  }

  get mountPath() {
    const d = this._driveFor(null, false);
    return (d && d.mountPath) || '';
  }

  mount(id) {
    const d = this._driveFor(id || null, true);
    return d ? d.mount() : undefined;
  }

  unmount(id) {
    const d = id ? this.drives.get(id) : this._driveFor(null, false);
    return d ? d.unmount() : undefined;
  }

  async stop() {
    await Promise.all([...this.drives.values()].map((d) => d.stop().catch(() => {})));
    this.emit('change');
  }

  shutdown() {
    for (const d of this.drives.values()) {
      try { d.shutdown(); } catch {}
    }
  }

  get view() {
    const active = this._driveFor(null, false);
    const base = active ? active.view : { mounted: '', busy: '', message: '', via: null };
    const list = [];
    const seen = new Set();
    if (this.phones && this.phones.byId) {
      for (const [id, u] of this.phones.byId) {
        const cur = u && u.link && u.link.current;
        if (!cur || cur.os !== 'android') continue;
        seen.add(id);
        const d = this.drives.get(id);
        const v = d ? d.view : { mounted: '', busy: '', message: '', via: null };
        list.push({ id, name: cur.name || id.slice(0, 8), ...v });
      }
    }
    // Include any still-mounted drive whose phone just disconnected so Unmount remains available
    for (const [id, d] of this.drives) {
      if (seen.has(id)) continue;
      const v = d.view;
      if (v.mounted || v.busy) list.push({ id, name: d.volume || id.slice(0, 8), ...v });
    }
    const anyMounted = !!base.mounted || list.some((x) => !!x.mounted);
    return { ...base, anyMounted, drives: list };
  }
}

module.exports = { PhoneDriveMesh };
