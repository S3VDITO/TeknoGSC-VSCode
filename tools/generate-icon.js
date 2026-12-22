#!/usr/bin/env node
// Generates icon.png (128x128) with zero dependencies: a dark rounded plate,
// a green "{ }" bracket pair and a yellow GSC script dot, drawn into a raw RGB
// buffer and encoded as PNG (IHDR/IDAT/IEND with zlib.deflateSync + CRC32).
"use strict";
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const W = 128;
const H = 128;
const px = new Uint8Array(W * H * 3); // RGB

function put(x, y, r, g, b) {
    if (x < 0 || x >= W || y < 0 || y >= H) return;
    const o = (y * W + x) * 3;
    px[o] = r; px[o + 1] = g; px[o + 2] = b;
}

// --- background: dark blue-gray plate with rounded corners -------------------
const BG = [24, 30, 42];
const CORNER = 22;
function inPlate(x, y) {
    const cx = Math.min(x, W - 1 - x);
    const cy = Math.min(y, H - 1 - y);
    if (cx >= CORNER || cy >= CORNER) return true;
    const dx = CORNER - cx;
    const dy = CORNER - cy;
    return dx * dx + dy * dy <= CORNER * CORNER;
}
for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
        if (inPlate(x, y)) put(x, y, BG[0], BG[1], BG[2]);
    }
}

// --- glyph drawing ------------------------------------------------------------
// A thick "G S C" text is painful without a font; the icon reads as a code
// bracket pair + script caret, which every code-extension icon language uses.
const GREEN = [106, 204, 116];
const YELLOW = [220, 197, 85];

// left "{"  (drawn as two mirrored arcs approximated by thick rounded strokes)
function thickLine(x0, y0, x1, y1, color, w) {
    const dx = x1 - x0, dy = y1 - y0;
    const len = Math.max(1, Math.hypot(dx, dy));
    const steps = Math.ceil(len * 2);
    for (let s = 0; s <= steps; s++) {
        const cx = Math.round(x0 + (dx * s) / steps);
        const cy = Math.round(y0 + (dy * s) / steps);
        for (let oy = -w; oy <= w; oy++) {
            for (let ox = -w; ox <= w; ox++) {
                if (ox * ox + oy * oy <= w * w) put(cx + ox, cy + oy, color[0], color[1], color[2]);
            }
        }
    }
}

// left brace "{" centered vertically: top hook, mid stem, bottom hook
thickLine(34, 36, 44, 44, GREEN, 3);
thickLine(44, 44, 44, 84, GREEN, 3);
thickLine(44, 84, 34, 92, GREEN, 3);
// right brace "}"
thickLine(94, 36, 84, 44, GREEN, 3);
thickLine(84, 44, 84, 84, GREEN, 3);
thickLine(84, 84, 94, 92, GREEN, 3);
// "gsc" script caret between the braces: three chevrons
thickLine(52, 52, 60, 64, YELLOW, 2);
thickLine(60, 64, 52, 76, YELLOW, 2);
thickLine(66, 52, 74, 64, YELLOW, 2);
thickLine(74, 64, 66, 76, YELLOW, 2);
thickLine(80, 52, 88, 64, YELLOW, 2);
thickLine(88, 64, 80, 76, YELLOW, 2);

// --- PNG encode ----------------------------------------------------------------
const crcTable = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        t[n] = c >>> 0;
    }
    return t;
})();
function crc32(buf) {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0);
ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8;   // bit depth
ihdr[9] = 2;   // color type: truecolor RGB
// raw scanlines with filter byte 0
const raw = Buffer.alloc(H * (1 + W * 3));
for (let y = 0; y < H; y++) {
    raw[y * (1 + W * 3)] = 0;
    Buffer.from(px.buffer, y * W * 3, W * 3).copy(raw, y * (1 + W * 3) + 1);
}
const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
]);

const out = path.join(__dirname, "..", "icon.png");
fs.writeFileSync(out, png);
console.log(`icon.png written: ${png.length} bytes`);
