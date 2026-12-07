// Seam (fork of TwinDesk) — Copyright (C) 2026 inukaasith & Seam contributors. GPL-3.0, see LICENSE.
// The computer's mouse on an Android phone/tablet as a real USB HID mouse (/dev/uhid over scrcpy):
// Android / Samsung One UI renders its own native hardware mouse cursor (honouring the device's
// Mouse & trackpad settings, hover states, I-beam text cursor, link pointer, DeX resize handles,
// and 120 Hz rendering) instead of Seam's software overlay arrow.
// Only through wireless debugging (scrcpy's control channel): Phone › Settings › Native Android mouse.
'use strict';

// Standard 5-button USB HID Mouse + 16-bit relative X/Y + Vertical Wheel + Horizontal AC Pan.
// Report layout (7 bytes):
//   byte 0:    buttons bitmask (bit 0 Left, 1 Right, 2 Middle, 3 Back, 4 Forward)
//   bytes 1-2: int16 LE relative X (-32767..32767)
//   bytes 3-4: int16 LE relative Y (-32767..32767)
//   byte 5:    int8 vertical scroll (-127..127)
//   byte 6:    int8 horizontal pan (-127..127)
const DESCRIPTOR = Buffer.from([
  0x05, 0x01,       // Usage Page (Generic Desktop)
  0x09, 0x02,       // Usage (Mouse)
  0xa1, 0x01,       // Collection (Application)
  0x09, 0x01,       //   Usage (Pointer)
  0xa1, 0x00,       //   Collection (Physical)
  0x05, 0x09,       //     Usage Page (Button)
  0x19, 0x01,       //     Usage Minimum (Button 1)
  0x29, 0x05,       //     Usage Maximum (Button 5)
  0x15, 0x00,       //     Logical Minimum (0)
  0x25, 0x01,       //     Logical Maximum (1)
  0x95, 0x05,       //     Report Count (5)
  0x75, 0x01,       //     Report Size (1)
  0x81, 0x02,       //     Input (Data, Variable, Absolute)
  0x95, 0x01,       //     Report Count (1)
  0x75, 0x03,       //     Report Size (3)
  0x81, 0x01,       //     Input (Constant) — padding
  0x05, 0x01,       //     Usage Page (Generic Desktop)
  0x09, 0x30,       //     Usage (X)
  0x09, 0x31,       //     Usage (Y)
  0x16, 0x01, 0x80, //     Logical Minimum (-32767)
  0x26, 0xff, 0x7f, //     Logical Maximum (32767)
  0x75, 0x10,       //     Report Size (16)
  0x95, 0x02,       //     Report Count (2)
  0x81, 0x06,       //     Input (Data, Variable, Relative)
  0x09, 0x38,       //     Usage (Wheel)
  0x15, 0x81,       //     Logical Minimum (-127)
  0x25, 0x7f,       //     Logical Maximum (127)
  0x75, 0x08,       //     Report Size (8)
  0x95, 0x01,       //     Report Count (1)
  0x81, 0x06,       //     Input (Data, Variable, Relative)
  0x05, 0x0c,       //     Usage Page (Consumer)
  0x0a, 0x38, 0x02, //     Usage (AC Pan)
  0x15, 0x81,       //     Logical Minimum (-127)
  0x25, 0x7f,       //     Logical Maximum (127)
  0x75, 0x08,       //     Report Size (8)
  0x95, 0x01,       //     Report Count (1)
  0x81, 0x06,       //     Input (Data, Variable, Relative)
  0xc0,             //   End Collection (Physical)
  0xc0,             // End Collection (Application)
]);

const ID = 2; // ID 1 is UhidKeyboard (shared/uhidkbd.js)
const NAME = 'Seam mouse';
// Button index (0 Left, 1 Right, 2 Middle, 3 Back, 4 Forward) -> HID bit.
const BTN_BIT = [0x01, 0x02, 0x04, 0x08, 0x10];

const clamp16 = (v) => Math.max(-32767, Math.min(32767, v | 0));
const clamp8 = (v) => Math.max(-127, Math.min(127, v | 0));

class UhidMouse {
  constructor(ctl) {
    this.ctl = ctl;
    this.made = false;
    this.buttons = 0;
    this.rx = 0;
    this.ry = 0;
    this.wx = 0;
    this.wy = 0;
  }

  ensure() {
    if (this.made) return;
    this.ctl.uhidCreate(ID, 0, 0, NAME, DESCRIPTOR);
    this.made = true;
  }

  _send(dx, dy, vWheel, hWheel) {
    this.ensure();
    const r = Buffer.alloc(7);
    r[0] = this.buttons & 0x1f;
    r.writeInt16LE(clamp16(dx), 1);
    r.writeInt16LE(clamp16(dy), 3);
    r.writeInt8(clamp8(vWheel), 5);
    r.writeInt8(clamp8(hWheel), 6);
    this.ctl.uhidInput(ID, r);
  }

  move(dx, dy) {
    this.rx += Number(dx) || 0;
    this.ry += Number(dy) || 0;
    const ix = Math.trunc(this.rx);
    const iy = Math.trunc(this.ry);
    if (!ix && !iy) return;
    this.rx -= ix;
    this.ry -= iy;
    this._send(ix, iy, 0, 0);
  }

  button(b, down) {
    const bit = BTN_BIT[b] || 0;
    if (!bit) return;
    const next = down ? (this.buttons | bit) : (this.buttons & ~bit);
    if (next === this.buttons && this.made) return;
    this.buttons = next;
    this._send(0, 0, 0, 0);
  }

  wheel(h, v) {
    this.wx += Number(h) || 0;
    this.wy += Number(v) || 0;
    const ih = Math.trunc(this.wx);
    const iv = Math.trunc(this.wy);
    if (!ih && !iv) return;
    this.wx -= ih;
    this.wy -= iv;
    this._send(0, 0, iv, ih);
  }

  release() {
    this.rx = 0;
    this.ry = 0;
    this.wx = 0;
    this.wy = 0;
    if (!this.made || !this.buttons) return;
    this.buttons = 0;
    this._send(0, 0, 0, 0);
  }

  destroy() {
    if (!this.made) return;
    this.release();
    this.made = false;
    if (typeof this.ctl.uhidDestroy === 'function') this.ctl.uhidDestroy(ID);
  }
}

function getUhidMouse(ctl, on) {
  if (!ctl || typeof ctl.uhidCreate !== 'function') return null;
  if (!on) {
    if (ctl.uhidMouse) {
      ctl.uhidMouse.destroy();
      ctl.uhidMouse = null;
    }
    return null;
  }
  if (!ctl.uhidMouse) ctl.uhidMouse = new UhidMouse(ctl);
  return ctl.uhidMouse;
}

module.exports = { UhidMouse, getUhidMouse, DESCRIPTOR, ID, BTN_BIT };
