/**
 * Generates assets/pipulse.ico (multi-resolution 32x32 & 256x256 32-bit RGBA PNG-packed Windows Icon)
 * and assets/pipulse.png using pure Node.js (zero external image dependencies).
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

// CRC32 implementation for PNG chunks
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePNG(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 6;  // RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter type 0 (None)
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0))
  ]);
}

function clamp(v, min, max) {
  return v < min ? min : (v > max ? max : v);
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

// Signed distance to a rounded box centered at (0,0) with half-size (bx, by) and corner radius r
function sdRoundedBox(px, py, bx, by, r) {
  const qx = Math.abs(px) - bx + r;
  const qy = Math.abs(py) - by + r;
  const outDist = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inDist = Math.min(Math.max(qx, qy), 0);
  return outDist + inDist - r;
}

// Signed distance to a line segment AB
function sdSegment(px, py, ax, ay, bx, by) {
  const pax = px - ax, pay = py - ay;
  const bax = bx - ax, bay = by - ay;
  const h = clamp((pax * bax + pay * bay) / (bax * bax + bay * bay), 0, 1);
  return Math.hypot(pax - bax * h, pay - bay * h);
}

function renderIconRGBA(size) {
  const buf = Buffer.alloc(size * size * 4);
  const aa = 1.8 / size;

  // Pulse ECG polyline points in normalized coordinates [-1, 1]
  const pulsePts = [
    [-0.64, 0.06],
    [-0.32, 0.06],
    [-0.20, -0.08],
    [-0.08, 0.34],
    [0.06, -0.38],
    [0.20, 0.18],
    [0.30, 0.06],
    [0.64, 0.06]
  ];

  // Raspberry berry node centers
  const berryNodes = [
    [0.0, -0.02, 0.22],
    [-0.21, -0.06, 0.17],
    [0.21, -0.06, 0.17],
    [-0.25, 0.16, 0.17],
    [0.25, 0.16, 0.17],
    [-0.12, 0.33, 0.16],
    [0.12, 0.33, 0.16],
    [0.0, 0.16, 0.21],
    [0.0, 0.40, 0.14]
  ];

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Normalized coords in [-1, 1]
      const nx = ((x + 0.5) / size) * 2 - 1;
      const ny = ((y + 0.5) / size) * 2 - 1;

      const dBox = sdRoundedBox(nx, ny, 0.90, 0.90, 0.38);
      const badgeAlpha = 1 - smoothstep(-aa, aa, dBox);

      if (badgeAlpha <= 0.001) {
        continue;
      }

      // Base dark obsidian gradient (#090d16 to #131c31)
      const grad = clamp((nx + ny + 2) / 4, 0, 1);
      let r = 9 + grad * 12;
      let g = 13 + grad * 17;
      let b = 22 + grad * 32;

      // Ambient crimson & cyan radial glow inside badge
      const radialCrimson = Math.exp(-((nx * nx + (ny - 0.1) * (ny - 0.1)) * 2.8));
      r += radialCrimson * 58;
      g += radialCrimson * 10;
      b += radialCrimson * 28;

      // Glowing border ring around rounded square
      const borderMask = smoothstep(-0.075, -0.02, dBox) * (1 - smoothstep(-0.015, aa, dBox));
      const borderTint = clamp((nx - ny + 2) / 4, 0, 1);
      const brR = 255 * (1 - borderTint) + 6 * borderTint;
      const brG = 42 * (1 - borderTint) + 182 * borderTint;
      const brB = 109 * (1 - borderTint) + 212 * borderTint;
      r = r * (1 - borderMask * 0.85) + brR * (borderMask * 0.85);
      g = g * (1 - borderMask * 0.85) + brG * (borderMask * 0.85);
      b = b * (1 - borderMask * 0.85) + brB * (borderMask * 0.85);

      // Emerald crown leaves at top (ny around -0.45)
      const leafL = Math.hypot((nx + 0.17) * 1.1, (ny + 0.43) * 1.65) - 0.19;
      const leafR = Math.hypot((nx - 0.17) * 1.1, (ny + 0.43) * 1.65) - 0.19;
      const leafC = Math.hypot(nx * 1.5, (ny + 0.50) * 1.4) - 0.16;
      const dLeaf = Math.min(leafL, leafR, leafC);
      const leafAlpha = 1 - smoothstep(-aa * 1.2, aa * 1.2, dLeaf);
      if (leafAlpha > 0) {
        const leafHighlight = clamp((-ny - 0.35) * 3, 0, 1);
        const lr = 16 + leafHighlight * 36;
        const lg = 185 + leafHighlight * 50;
        const lb = 129 + leafHighlight * 40;
        r = r * (1 - leafAlpha) + lr * leafAlpha;
        g = g * (1 - leafAlpha) + lg * leafAlpha;
        b = b * (1 - leafAlpha) + lb * leafAlpha;
      }

      // Raspberry crimson berry cluster
      let dBerry = 999;
      for (let i = 0; i < berryNodes.length; i++) {
        const [bx, by, br] = berryNodes[i];
        const d = Math.hypot(nx - bx, ny - by) - br;
        if (d < dBerry) dBerry = d;
      }
      const berryAlpha = 1 - smoothstep(-aa * 1.2, aa * 1.2, dBerry);
      if (berryAlpha > 0) {
        const shade = clamp(1 - Math.hypot(nx - 0.08, ny - 0.02) * 1.1, 0, 1);
        const cr = 225 + shade * 30;
        const cg = 28 + shade * 38;
        const cb = 92 + shade * 35;
        r = r * (1 - berryAlpha) + cr * berryAlpha;
        g = g * (1 - berryAlpha) + cg * berryAlpha;
        b = b * (1 - berryAlpha) + cb * berryAlpha;
      }

      // Glowing ECG Pulse waveform across center
      let dPulse = 999;
      for (let i = 0; i < pulsePts.length - 1; i++) {
        const [ax, ay] = pulsePts[i];
        const [bx, by] = pulsePts[i + 1];
        const d = sdSegment(nx, ny, ax, ay, bx, by);
        if (d < dPulse) dPulse = d;
      }

      // Outer cyan/white glow of pulse line
      const pulseGlow = Math.exp(-dPulse * 14);
      r += pulseGlow * 45;
      g += pulseGlow * 215;
      b += pulseGlow * 245;

      // Crisp white/cyan core of pulse line
      const strokeThickness = size <= 32 ? 0.068 : 0.052;
      const pulseCore = 1 - smoothstep(strokeThickness - aa * 1.2, strokeThickness + aa * 1.2, dPulse);
      if (pulseCore > 0) {
        r = r * (1 - pulseCore) + 245 * pulseCore;
        g = g * (1 - pulseCore) + 253 * pulseCore;
        b = b * (1 - pulseCore) + 255 * pulseCore;
      }

      const idx = (y * size + x) * 4;
      buf[idx] = clamp(Math.round(r), 0, 255);
      buf[idx + 1] = clamp(Math.round(g), 0, 255);
      buf[idx + 2] = clamp(Math.round(b), 0, 255);
      buf[idx + 3] = clamp(Math.round(badgeAlpha * 255), 0, 255);
    }
  }
  return buf;
}

function buildICO(pngEntries) {
  // ICONDIR (6 bytes) + N * ICONDIRENTRY (16 bytes each)
  const count = pngEntries.length;
  const headerSize = 6 + count * 16;
  const header = Buffer.alloc(headerSize);
  header.writeUInt16LE(0, 0);     // Reserved
  header.writeUInt16LE(1, 2);     // Type 1 = ICO
  header.writeUInt16LE(count, 4); // Image count

  let offset = headerSize;
  pngEntries.forEach((entry, idx) => {
    const entryOffset = 6 + idx * 16;
    header[entryOffset] = entry.size >= 256 ? 0 : entry.size;     // Width (0 = 256)
    header[entryOffset + 1] = entry.size >= 256 ? 0 : entry.size; // Height (0 = 256)
    header[entryOffset + 2] = 0;                                  // Palette count
    header[entryOffset + 3] = 0;                                  // Reserved
    header.writeUInt16LE(1, entryOffset + 4);                     // Color planes
    header.writeUInt16LE(32, entryOffset + 6);                    // Bits per pixel
    header.writeUInt32LE(entry.png.length, entryOffset + 8);      // Size of image data
    header.writeUInt32LE(offset, entryOffset + 12);               // Offset of image data
    offset += entry.png.length;
  });

  return Buffer.concat([header, ...pngEntries.map((e) => e.png)]);
}

function main() {
  const assetsDir = path.resolve(__dirname, '..', '..', 'assets');
  if (!fs.existsSync(assetsDir)) {
    fs.mkdirSync(assetsDir, { recursive: true });
  }

  const sizes = [16, 32, 48, 256];
  const entries = sizes.map((size) => {
    const rgba = renderIconRGBA(size);
    const png = encodePNG(size, size, rgba);
    return { size, png };
  });

  const icoBuffer = buildICO(entries);
  const icoPath = path.join(assetsDir, 'pipulse.ico');
  const pngPath = path.join(assetsDir, 'pipulse.png');

  fs.writeFileSync(icoPath, icoBuffer);
  fs.writeFileSync(pngPath, entries[entries.length - 1].png);

  console.log(`[PiPulse Icon] Generated ${icoPath} (${icoBuffer.length} bytes, sizes: ${sizes.join(', ')}px)`);
}

main();
