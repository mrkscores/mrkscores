// 凱爺抄譜格式生成：forScore (.4sc) + GoodNotes (.goodnotes)，純 JS、零依賴注入
// 與 annotate-core.js 共用同一批校準後 items（座標 150dpi px、cx/baseline、size pt、
// color 'blue'|'green'|'note'|[r,g,b]），瀏覽器 / Node / Workers 同一份程式、結果一致。
// 本地對照實作：lonely-heart/make_4sc.py、pdf_to_goodnotes.py、cosi-recit/inject_highlight.py
// 底稿 pdfBytes 須已壓水印（商用）或原譜（自用）；文字/高光以原生可編輯物件注入。
import { BLUE, GREEN } from './annotate-core.js';

const PT_TO_CANVAS = 11 / 6;
const PX_TO_CANVAS = (72 / 150) * (11 / 6); // 0.88
const INSET = 10.0, BASELINE_RATIO = 1.06, CONTENT_H_RATIO = 20 / 14;
const enc = new TextEncoder(), dec = new TextDecoder();
const concat = (parts) => {
  const n = parts.reduce((a, p) => a + p.length, 0), out = new Uint8Array(n);
  let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out;
};
const b64d = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

// ---------- CRC32 / SHA-1 / UUIDv5（與 Python uuid5 NAMESPACE_URL 一致） ----------
const CRC_TABLE = (() => { const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
export function crc32(bytes) { let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function sha1(msg) {
  const ml = msg.length, total = (((ml + 9 + 63) >> 6) << 6), buf = new Uint8Array(total);
  buf.set(msg); buf[ml] = 0x80;
  const dv = new DataView(buf.buffer); dv.setUint32(total - 4, ml * 8);
  let h = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
  const w = new Uint32Array(80), rol = (x, n) => (x << n) | (x >>> (32 - n));
  for (let off = 0; off < total; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4);
    for (let i = 16; i < 80; i++) w[i] = rol(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    let [a, b, c, d, e] = h;
    for (let i = 0; i < 80; i++) {
      let f, k;
      if (i < 20) { f = (b & c) | (~b & d); k = 0x5a827999; }
      else if (i < 40) { f = b ^ c ^ d; k = 0x6ed9eba1; }
      else if (i < 60) { f = (b & c) | (b & d) | (c & d); k = 0x8f1bbcdc; }
      else { f = b ^ c ^ d; k = 0xca62c1d6; }
      const tmp = (rol(a, 5) + f + e + k + w[i]) | 0;
      e = d; d = c; c = rol(b, 30); b = a; a = tmp;
    }
    h = h.map((v, i) => (v + [a, b, c, d, e][i]) | 0);
  }
  const out = new Uint8Array(20), odv = new DataView(out.buffer);
  h.forEach((v, i) => odv.setUint32(i * 4, v >>> 0)); return out;
}
const NS_URL = Uint8Array.from([0x6b,0xa7,0xb8,0x11,0x9d,0xad,0x11,0xd1,0x80,0xb4,0x00,0xc0,0x4f,0xd4,0x30,0xc8]);
export function uuid5(name) {
  const hash = sha1(concat([NS_URL, enc.encode(name)])).slice(0, 16);
  hash[6] = (hash[6] & 0x0f) | 0x50; hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = [...hash].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}
async function seedOf(pdfBytes, title) {
  if (globalThis.crypto?.subtle) {
    const h = new Uint8Array(await crypto.subtle.digest('SHA-256', pdfBytes));
    return [...h.slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('') + ' ' + title;
  }
  return [...sha1(pdfBytes).slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('') + ' ' + title;
}

// ---------- 壓縮（CompressionStream：瀏覽器/Node/Workers 皆有；無則 stored） ----------
async function deflateRaw(bytes) {
  if (typeof CompressionStream === 'undefined') return null;
  const cs = new CompressionStream('deflate-raw');
  const buf = await new Response(new Blob([bytes]).stream().pipeThrough(cs)).arrayBuffer();
  return new Uint8Array(buf);
}
async function gzip(bytes) {
  const cs = new CompressionStream('gzip');
  const buf = await new Response(new Blob([bytes]).stream().pipeThrough(cs)).arrayBuffer();
  return new Uint8Array(buf);
}

// ---------- ZIP writer ----------
async function zipWrite(members, order) {
  const parts = [], central = []; let offset = 0;
  for (const name of order) {
    const data = members[name], nameB = enc.encode(name), crc = crc32(data);
    const comp = await deflateRaw(data);
    const useDeflate = comp && comp.length < data.length;
    const body = useDeflate ? comp : data, method = useDeflate ? 8 : 0;
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true);
    lh.setUint16(6, 0x800, true); lh.setUint16(8, method, true);
    lh.setUint16(10, 0, true); lh.setUint16(12, 0x21, true); // 1980-01-01
    lh.setUint32(14, crc, true); lh.setUint32(18, body.length, true);
    lh.setUint32(22, data.length, true); lh.setUint16(26, nameB.length, true);
    parts.push(new Uint8Array(lh.buffer), nameB, body);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true);
    ch.setUint16(8, 0x800, true); ch.setUint16(10, method, true);
    ch.setUint16(12, 0, true); ch.setUint16(14, 0x21, true);
    ch.setUint32(16, crc, true); ch.setUint32(20, body.length, true);
    ch.setUint32(24, data.length, true); ch.setUint16(28, nameB.length, true);
    ch.setUint32(42, offset, true);
    central.push(concat([new Uint8Array(ch.buffer), nameB]));
    offset += 30 + nameB.length + body.length;
  }
  const cdSize = central.reduce((a, c) => a + c.length, 0);
  const eo = new DataView(new ArrayBuffer(22));
  eo.setUint32(0, 0x06054b50, true); eo.setUint16(8, order.length, true);
  eo.setUint16(10, order.length, true); eo.setUint32(12, cdSize, true);
  eo.setUint32(16, offset, true);
  return concat([...parts, ...central, new Uint8Array(eo.buffer)]);
}

// ---------- Apple binary plist writer（dict/array/string/int/real/data/bool） ----------
export function bplist(root) {
  const objects = [], seen = new Map();
  const intern = (v) => {
    if (v !== null && typeof v === 'object' && !(v instanceof Uint8Array)) {
      if (seen.has(v)) return seen.get(v);
      const idx = objects.length; objects.push(null); seen.set(v, idx);
      objects[idx] = v;
      if (Array.isArray(v)) v.forEach(intern);
      else Object.entries(v).forEach(([k, val]) => { intern(k); intern(val); });
      return idx;
    }
    const key = typeof v + ':' + (v instanceof Uint8Array ? 'data' + v.length + crc32(v) : String(v));
    if (seen.has(key)) return seen.get(key);
    const idx = objects.length; objects.push(v); seen.set(key, idx); return idx;
  };
  intern(root);
  const refSize = objects.length < 256 ? 1 : objects.length < 65536 ? 2 : 4;
  const ref = (i) => { const b = new Uint8Array(refSize);
    for (let k = refSize - 1; k >= 0; k--) { b[k] = i & 0xff; i >>= 8; } return b; };
  const intBytes = (v) => { // plist int: 1/2/4/8 bytes big-endian
    for (const n of [1, 2, 4, 8]) if (v >= 0 && v < 2 ** (8 * n)) {
      const b = new Uint8Array(n); let x = v;
      for (let k = n - 1; k >= 0; k--) { b[k] = x % 256; x = Math.floor(x / 256); }
      return [Math.log2(n), b]; }
    throw new Error('int too large'); };
  const marker = (type, count) => {
    if (count < 15) return Uint8Array.from([(type << 4) | count]);
    const [sz, ib] = intBytes(count);
    return concat([Uint8Array.from([(type << 4) | 15, 0x10 | sz]), ib]); };
  const encode = (v) => {
    if (v === null) return Uint8Array.from([0x00]);
    if (v === true) return Uint8Array.from([0x09]);
    if (v === false) return Uint8Array.from([0x08]);
    if (typeof v === 'number') {
      if (Number.isInteger(v) && v >= 0) { const [sz, ib] = intBytes(v);
        return concat([Uint8Array.from([0x10 | sz]), ib]); }
      const b = new Uint8Array(9); b[0] = 0x23;
      new DataView(b.buffer).setFloat64(1, v); return b; }
    if (v instanceof Uint8Array) return concat([marker(4, v.length), v]);
    if (typeof v === 'string') {
      if (/^[\x00-\x7f]*$/.test(v)) return concat([marker(5, v.length), enc.encode(v)]);
      const b = new Uint8Array(v.length * 2), dv = new DataView(b.buffer);
      for (let i = 0; i < v.length; i++) dv.setUint16(i * 2, v.charCodeAt(i));
      return concat([marker(6, v.length), b]); }
    if (Array.isArray(v)) return concat([marker(10, v.length), ...v.map((x) => ref(intern(x)))]);
    const keys = Object.keys(v);
    return concat([marker(13, keys.length),
      ...keys.map((k) => ref(intern(k))), ...keys.map((k) => ref(intern(v[k])))]);
  };
  const chunks = [enc.encode('bplist00')], offsets = []; let pos = 8;
  for (const o of objects) { const e = encode(o); offsets.push(pos); chunks.push(e); pos += e.length; }
  const offSize = pos < 256 ? 1 : pos < 65536 ? 2 : pos < 2 ** 32 ? 4 : 8;
  const offTable = new Uint8Array(offsets.length * offSize);
  offsets.forEach((o, i) => { let x = o;
    for (let k = offSize - 1; k >= 0; k--) { offTable[i * offSize + k] = x % 256; x = Math.floor(x / 256); } });
  const trailer = new Uint8Array(32), tdv = new DataView(trailer.buffer);
  trailer[6] = offSize; trailer[7] = refSize;
  tdv.setBigUint64(8, BigInt(objects.length)); tdv.setBigUint64(16, 0n);
  tdv.setBigUint64(24, BigInt(pos));
  return concat([...chunks, offTable, trailer]);
}

// ---------- PNG（高光繪圖層，stored zlib 免壓縮依賴） ----------
function pngChunk(type, data) {
  const len = new Uint8Array(4); new DataView(len.buffer).setUint32(0, data.length);
  const td = concat([enc.encode(type), data]);
  const crc = new Uint8Array(4); new DataView(crc.buffer).setUint32(0, crc32(td));
  return concat([len, td, crc]);
}
export async function highlightPng(width, height, rects) {
  // rects: [{x0,y0,x1,y1}] px；黃色 alpha 128 圓角矩形（與本地 forScore 高光一致）
  const raw = new Uint8Array(height * (1 + width * 4));
  for (const r of rects) {
    const x0 = Math.max(0, Math.floor(r.x0)), x1 = Math.min(width, Math.ceil(r.x1));
    const y0 = Math.max(0, Math.floor(r.y0)), y1 = Math.min(height, Math.ceil(r.y1));
    const rad = (y1 - y0) / 2, cy = (y0 + y1) / 2;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const dx = x < x0 + rad ? x0 + rad - x : x > x1 - rad ? x - (x1 - rad) : 0;
      const dy = Math.abs(y + 0.5 - cy);
      if (dx * dx + dy * dy > rad * rad) continue;
      const o = y * (1 + width * 4) + 1 + x * 4;
      raw[o] = 255; raw[o + 1] = 255; raw[o + 2] = 0; raw[o + 3] = 128;
    }
  }
  if (typeof CompressionStream !== 'undefined') {
    const cs = new CompressionStream('deflate');
    const idat = new Uint8Array(await new Response(
      new Blob([raw]).stream().pipeThrough(cs)).arrayBuffer());
    const ihdr = new Uint8Array(13), dv = new DataView(ihdr.buffer);
    dv.setUint32(0, width); dv.setUint32(4, height); ihdr[8] = 8; ihdr[9] = 6;
    return concat([Uint8Array.from([137,80,78,71,13,10,26,10]),
      pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', new Uint8Array(0))]);
  }
  const blocks = []; let adlerA = 1, adlerB = 0;
  for (let i = 0; i < raw.length; i++) { adlerA = (adlerA + raw[i]) % 65521; adlerB = (adlerB + adlerA) % 65521; }
  for (let i = 0; i < raw.length; i += 65535) {
    const chunk = raw.subarray(i, i + 65535), last = i + 65535 >= raw.length;
    const hdr = new Uint8Array(5); hdr[0] = last ? 1 : 0;
    new DataView(hdr.buffer).setUint16(1, chunk.length, true);
    new DataView(hdr.buffer).setUint16(3, 0xffff - chunk.length, true);
    blocks.push(hdr, chunk);
  }
  const adler = new Uint8Array(4);
  new DataView(adler.buffer).setUint32(0, ((adlerB << 16) | adlerA) >>> 0);
  const idat = concat([Uint8Array.from([0x78, 0x01]), ...blocks, adler]);
  const ihdr = new Uint8Array(13), dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width); dv.setUint32(4, height); ihdr[8] = 8; ihdr[9] = 6;
  return concat([Uint8Array.from([137,80,78,71,13,10,26,10]),
    pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', new Uint8Array(0))]);
}

// ---------- 共用：顏色 / 量寬 ----------
function resolveRgb(c) {
  if (Array.isArray(c)) return c;
  return c === 'green' ? GREEN : BLUE;
}
function estimateMeasure(text, sizePt) { // 無字型量測時 fallback（同 pdf_to_goodnotes.py）
  let w = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if ((cp >= 0x1100 && cp <= 0x9fff) || (cp >= 0xf900 && cp <= 0xfaff) ||
        (cp >= 0xac00 && cp <= 0xd7af) || (cp >= 0xff00 && cp <= 0xff60)) w += sizePt;
    else if (ch === ' ') w += 0.3 * sizePt;
    else if ('():'.includes(ch)) w += 0.35 * sizePt;
    else w += 0.55 * sizePt;
  }
  return w;
}

// ---------- forScore .4sc ----------
// items 已校準；pageSizes [{width,height}] pt；highlights [{page,y,x1,x2,height?}] 150dpi px（y=譜表中心，height 預設 42）
// fontSize = size pt（手標樣本校準：藍字約歌詞 70%）；顏色僅 8 色名，藍→Blue 綠→Green
export async function buildForscore({ pdfBytes, title, fileName, items, pageSizes,
                                      highlights = [], measure = estimateMeasure, dpi = 150 }) {
  const name = fileName || (title + '.pdf');
  const layer = uuid5('mrk-forscore-layer ' + title + ' ' + pdfBytes.length);
  const d = { pdfData: pdfBytes, [name + '|title']: title };
  const PX = 72 / dpi;
  for (let p = 0; p < pageSizes.length; p++) { const ps = pageSizes[p];
    const W = ps.width / PX, H = ps.height / PX;
    const anns = items.filter((it) => it.page === p).map((it) => {
      const fs = it.size, textWPx = measure(it.text, it.size) / PX;
      return {
        text: it.text,
        'origin.x': (it.cx - textWPx / 2) / W,
        'origin.y': (it.baseline - it.size / PX) / H,
        'size.x': [...it.text].length * fs * 1.15,
        'size.y': fs * 2.5,
        fontSize: fs,
        fontColor: resolveRgb(it.color)[1] === GREEN[1] && resolveRgb(it.color)[2] === 0 ? 'Green' : 'Blue',
        fontFace: 'Helvetica', fontWeight: 0,
        layerID: layer, layerVisible: 1, kRecoverableDestination: 2,
      };
    });
    if (anns.length) d[`${name}|${p + 1}|textAnnotations`] = anns;
    const hl = highlights.filter((h) => h.page === p);
    if (hl.length) {
      const scale = 2 * PX; // png 寬 = 頁 pt ×2
      d[`${name}|${p + 1}.png`] = await highlightPng(
        Math.round(ps.width * 2), Math.round(ps.height * 2),
        hl.map((h) => { const hh = (h.height || 42) / 2;
          return { x0: h.x1 * scale, y0: (h.y - hh) * scale, x1: h.x2 * scale, y1: (h.y + hh) * scale }; }));
    }
  }
  return gzip(bplist(d));
}

// ---------- GoodNotes .goodnotes ----------
// 骨架模板（事件/文字框/高光筆劃紀錄格式）內嵌，UUID 全重新生成；
// 事件 f11 唯一、序號嚴格遞增（2026-12-18 只剩 1 頁 bug 的防呆，validate 逐項驗）
const TPL = {"docUuid": "CCC762C8-953C-4F45-A064-E486BA9D524C", "attDocUuid": "96A67888-CC22-571A-8B7B-83B73EEC63C2", "attFileUuid": "5F3AAEDF-1DF0-4458-8B06-D68DB17E9BBE", "events": {"30": "CiRDQ0M3NjJDOC05NTNDLTRGNDUtQTA2NC1FNDg2QkE5RDUyNEPyAbUCCiRDQ0M3NjJDOC05NTNDLTRGNDUtQTA2NC1FNDg2QkE5RDUyNEMSPQoxcGRmY29mZmVlLmNvbS1rb3JuZ29sZC1tZWluLXNlaG5lbi1tZWluLXdhaG5lbnBkZhIICAEQnMzVkQoaMAokQzRFQTQwNDItRkQwQy00NUIyLUE0QkQtRjRCNDA4RjUwRDMzEggIARCux7KLDDINCgFQEggIARDjqcOiBjowCiQ1QTUzRTg5RS1GNEMyLTQ1NDgtOEREMy1FOURGOUZCNDU5MkUSCAgBEOrwvIYDSgVlbl9VU1G/q7Gi6iR5QlokQ0MxQjlGOUItRUJGQi00QTNCLUEwOTMtNDMzN0I0OTA1MEE4aIyfntaYz9iBanCg3dLRkTKKAQCSAQCaAQoSCAgBENfhquQJoAEY", "6": "CiQ5NkE2Nzg4OC1DQzIyLTU3MUEtOEI3Qi04M0I3M0VFQzYzQzIyvwEKJDk2QTY3ODg4LUNDMjItNTcxQS04QjdCLTgzQjczRUVDNjNDMhIkNUYzQUFFREYtMURGMC00NDU4LThCMDYtRDY4REIxN0U5QkJFKMXQfDIkQ0NDNzYyQzgtOTUzQy00RjQ1LUEwNjQtRTQ4NkJBOUQ1MjRDUdP1saLqJHlCWiREMkUzRkQyRC1EMzZELTRGQ0EtODVCRS0zMjIyNjQ2NUYzQTNiBAgBEAVwjJ+e1pjP2IFqeKHd0tGRMoABGA==", "2": "CiQzMEIwMDBCQi02NjQxLTU3NkMtOThCOC04RUM3QUZBRjdERUMS9gEKJENDQzc2MkM4LTk1M0MtNEY0NS1BMDY0LUU0ODZCQTlENTI0QxIkMzBCMDAwQkItNjY0MS01NzZDLTk4QjgtOEVDN0FGQUY3REVDIiQ5NkE2Nzg4OC1DQzIyLTU3MUEtOEI3Qi04M0I3M0VFQzYzQzIoAUIKDQBAjEQV9si/RFGbWrKi6iR5QlokNDlCRjdGQ0QtMUYyMC00QTlBLUJFQUUtOTQ4ODBCMENDOTYyYgoSCAgBEKyYxNINagoSCAgBEKHIg9UKeIyfntaYz9iBaoABot3S0ZEyigEKEggIARC86bHrA5oBChIICAEQ+tDihgioARg=", "54": "CiRBNTYxN0VGRS1FRUY1LTUwNTYtOEU2QS1EOUJFQTI4QTZGNzGyA9QBCiRDQ0M3NjJDOC05NTNDLTRGNDUtQTA2NC1FNDg2QkE5RDUyNEMSJEE1NjE3RUZFLUVFRjUtNTA1Ni04RTZBLUQ5QkVBMjhBNkY3MRowCiQzMEIwMDBCQi02NjQxLTU3NkMtOThCOC04RUM3QUZBRjdERUMSCAgBENyxvb8KIhIKBjRPTXJjMRIICAEQy9zAsAVRqJK4ouokeUJaJDJBMkY3MzEyLUU2Q0EtNDc0NS1CMURGLUQzMzkyRTBFN0U1OWiMn57WmM/YgWpwp93S0ZEyeBg=", "31": "CiRDQ0M3NjJDOC05NTNDLTRGNDUtQTA2NC1FNDg2QkE5RDUyNEP6AY0BCiRDQ0M3NjJDOC05NTNDLTRGNDUtQTA2NC1FNDg2QkE5RDUyNEMSIwoXbWVpbiBzZWhuZW4gbWVpbiB3YWhuZW4SCAgCENGg+4wNUQZpOKjqJHlCWiQxMUIwQTVCRC02MTlELTRGQTEtQTY0Qy1GMTY3RDM0NTkxMjBojJ+e1pjP2IFqcLHd0tGRMngY", "105": "CiQ5NkE2Nzg4OC1DQzIyLTU3MUEtOEI3Qi04M0I3M0VFQzYzQzLKBo4BEiRDQ0M3NjJDOC05NTNDLTRGNDUtQTA2NC1FNDg2QkE5RDUyNEMaJDk2QTY3ODg4LUNDMjItNTcxQS04QjdCLTgzQjczRUVDNjNDMlEjeQ+j6iR5QlokNzJGQUM4RTYtNDM4MC00NEI3LTkwQjgtODk3Njk3QTE3QzJDaIyfntaYz9iBanCu3dLRkTJ4GA==", "103": "CiQ5NkE2Nzg4OC1DQzIyLTU3MUEtOEI3Qi04M0I3M0VFQzYzQzK6BroBCiQ5NkE2Nzg4OC1DQzIyLTU3MUEtOEI3Qi04M0I3M0VFQzYzQzISJENDQzc2MkM4LTk1M0MtNEY0NS1BMDY0LUU0ODZCQTlENTI0Q1FMeQ+j6iR5QlokRkM4NkU0RjEtMzQ3OS00M0RELTgwNTUtQzkwODM4MkY3QzI4cAGCASQwMDEyMEFBNi1BM0MwLTQ2OUItOTQ4Ri1FMjlEMTcxODBCOEKQAYyfntaYz9iBapgBr93S0ZEyoAEY"}, "textHeader": "CiRFRkNBRTA0MC03NkQwLTRERTQtODE3My1CMTZBMEMwNkUxQkMSBwgBEMeG1iZAi9uAuK7RpPF5SL6JKHCFKoABHw==", "textBody": "CiRFRkNBRTA0MC03NkQwLTRERTQtODE3My1CMTZBMEMwNkUxQkMQHxoHCAEQx4bWJjoJCgcILRCZ4IZoSAGiAREKCg3MuONDFTrCiEQdAACAP6oBERIPDQAABEMVAAAAQh0AAIB/sgECCgDyARMKEQoPDQAAgD8VAACAPx0AAIA/+gEXEgIKABoRCg8NAACAPxUAAIA/HQAAgD+CArwBCpUBEoYBYnY0MYMAAAB2AAAA8B0KgAEKGOWcqOiInui5iOS4reaIkeabvueNsuW+lxI3Gg8Vx/T0Ph0AAIA/JQUA8gryAQtQaW5nRmFuZyBUQ8UCAABgQeAD7Pz/AQDyAQG1BAAAysMaKwoCCgASCwgWAGf///8BGhYNABEQFABw/////wEgAWJ2NCQaCMebCX7WuWZlIAESCg0AAOBCFQAAoEFSFA0AACBBFQAAIEEdAAAgQSUAACBBWgCKAg4KBSXNzEw+GgUVAACgQA==", "schema": "CB8=", "strokeHeader": "CiQ1RTQ1NTU1OS00MzAwLTQzRjItODQ0Ni03REIwRkY2MUVFNDcSCAgCEMiJhcYNQIvbgLiu0aTxeUibxR0=", "strokeBody": "CiQ1RTQ1NTU1OS00MzAwLTQzRjItODQ0Ni03REIwRkY2MUVFNDcS7whidjQxbQYAAF8EAADzBnRwbABtBgAAdnVBKHYpQShTKHV1KQgAAAoAkAABAAAAwEFZAAEAHwECAJ7xAgAADf8oQ7dBkURYAAAAE/EtDAAxGeMyCAAxINU3CAAxJsc8CAAxLLlBCAAxMqtGCAAxOJ1LCAAxPo9QCAAxRIFVCAAxSnNaCAAxUGVfCAAxVldkCAAxXElpCAAxYjtuCAAxaC1zCAAxbx94CAAxdhF9CAAxvgGBCAAxwXqDCAAxxPOFCAAxx2yICAAxyuWKCAAxzV6NCAAx0NePCAAx01CSCAAx1smUCAAx2UKXCAAx3LuZCAAx3zScCAAx4q2eCAAx5SahCAAx6J+jCAAx6ximCAAx7pGoCAAx8QqrCAAx9IOtCAAx9/yvCAAx+nWyCAAx/u60CAAxAWi3CAAxBOG5CAAxB1q8CAAxCtO+CAAxDUzBCAAxEMXDCAAxEz7GCAAxFrfICAAxGjDLCAAxHanNCAAxICLQCAAxI5vSCAAxJhTVCAAxKY3XCAAxLAbaCAAxL3/cCAAxMvjeCAAxNXHhCAAxOOrjCAAxO2PmCAAxPtzoCAAxQVXrCAAxRM7tCAAxR0fwCAAxSsDyCAAxTTn1CAAxULL3CAAxUyv6CAAxVqT8CAAxWR3/CABALssARDQCMbAHAggAMTFEAwgAMbKABAgAMTS9BQgAMbb5BggAMTc2CAgAMbhyCQgAMTqvCggAMbzrCwgAMT4oDQgAMcBkDggAMUGhDwgAMcLdEAgAMUQaEggAMcZWEwgAMUeTFAgAMcjPFQgAMUoMFwgAMcxIGAgAMU2FGQgAMc7BGggAMVD+GwgAMdI6HQgAMVN3HggAMdSzHwgAMVbwIAgAMdgsIggAMVlpIwgAMdqlJAgAMVziJQgAMd4eJwgAMV9bKAgAMeCXKQgAMWLUKggAMeQQLAgAMWVNLQgAMeaJLggAMWjGLwgAMeoCMQgAMWs/MggAMex7MwgAMW64NAgAMfD0NQgAMXExNwgAMfNtOAgAMXWqOQgAMfbmOggAMXgjPAgAMflfPQgAMXqcPggAMfzYPwgAMX0VQQgAMf5RQggAMYCOQwgAMQLLRAgAMYMHRggAMQVERwgAMYeASAgAMQi9SQgAMYr5SggAMQw2TAgAMY1yTQgAMQ6vTggAMZDrTwgAMRIoUQgAMZNkUggAMRShUwgAMZbdVAgAMRgaVggAMZlWVwgAMRqTWAgAMZzPWQgAMR4MWwgAMZ9IXAgAMSCFXQgAMaLBXggAMST+XwgAMaU6YQgAMSd3YggAMamzYwgAMSrwZAgAMassZggAMSxpZwgAMa6laAgAMTDiaQgAMbEeawgAMTJbbAgAMbSXbQgAMTbUbggAMbgQcAgAMTpNcQgAMbuJcggAMTzGcwgAMb4CdQgAMUA/dggAMcF7dwgAMUK4eAgAMcT0eQgAMUUxewgAMcZtfAgAMUiqfQgAMcrmfggAMaYRgAgAIuevCAAxKE6BEACAaOyBRLdBkURidjQkIg8NAACAPxUAAIA/JQAAAD8oATIAOgkKBwgDEIvajRlKAHoICAIQyImFxg0="};

function varint(n) { const out = []; let x = BigInt(n) & ((1n << 64n) - 1n);
  do { let b = Number(x & 0x7fn); x >>= 7n; if (x) b |= 0x80; out.push(b); } while (x);
  return Uint8Array.from(out); }
const fBytes = (num, data) => concat([varint(num << 3 | 2), varint(data.length), data]);
const fVarint = (num, v) => concat([varint(num << 3), varint(v)]);
const fFloat = (num, v) => { const b = new Uint8Array(4);
  new DataView(b.buffer).setFloat32(0, v, true);
  return concat([varint(num << 3 | 5), b]); };

function parseProtoList(data) { // -> [{num, wt, value}] 保留順序
  const fields = []; let i = 0;
  const readVarint = () => { let result = 0n, shift = 0n;
    while (true) { const b = data[i++]; result |= BigInt(b & 0x7f) << shift;
      if (!(b & 0x80)) break; shift += 7n; } return result; };
  while (i < data.length) {
    const tag = Number(readVarint()), num = tag >> 3, wt = tag & 7;
    let value;
    if (wt === 0) value = readVarint();
    else if (wt === 2) { const len = Number(readVarint()); value = data.subarray(i, i + len); i += len; }
    else if (wt === 5) { value = data.subarray(i, i + 4); i += 4; }
    else if (wt === 1) { value = data.subarray(i, i + 8); i += 8; }
    else throw new Error('proto wt ' + wt);
    fields.push({ num, wt, value });
  }
  return fields;
}
function parseProto(data) {
  const fields = new Map();
  for (const f of parseProtoList(data)) {
    if (!fields.has(f.num)) fields.set(f.num, []);
    fields.get(f.num).push(f);
  }
  return fields;
}
const getBytes = (data, num) => parseProto(data).get(num)?.[0]?.value;
function rebuild(data, replace) { // replace: {field: encodedBytes|null} 只換第一個
  const out = [], done = new Set();
  for (const { num, wt, value } of parseProtoList(data)) {
    if (num in replace && !done.has(num)) { done.add(num);
      if (replace[num]) out.push(replace[num]); continue; }
    if (wt === 0) out.push(fVarint(num, value));
    else if (wt === 2) out.push(fBytes(num, value));
    else if (wt === 5) out.push(concat([varint(num << 3 | 5), value]));
    else out.push(concat([varint(num << 3 | 1), value]));
  }
  return concat(out);
}
const records = (list) => concat(list.map((r) => concat([varint(r.length), r])));
function appleCompress(raw) { // LZ4 literal block（同 pdf_to_goodnotes.py）
  const n = raw.length, head = [];
  if (n < 15) head.push(n << 4);
  else { head.push(0xf0); let rem = n - 15;
    while (rem >= 255) { head.push(255); rem -= 255; } head.push(rem); }
  const blk = concat([Uint8Array.from(head), raw]);
  const hdr = new Uint8Array(12); hdr.set(enc.encode('bv41'));
  const dv = new DataView(hdr.buffer);
  dv.setUint32(4, raw.length, true); dv.setUint32(8, blk.length, true);
  return concat([hdr, blk, enc.encode('bv4$')]);
}
function appleDecompress(data) { // 僅供自檢往返（literal + match 皆支援）
  const out = []; let i = 12;
  while (i < data.length - 4) {
    const token = data[i++]; let litLen = token >> 4;
    if (litLen === 15) { let b; do { b = data[i++]; litLen += b; } while (b === 255); }
    for (let k = 0; k < litLen; k++) out.push(data[i++]);
    if (i >= data.length - 4) break;
    const offset = data[i] | (data[i + 1] << 8); i += 2;
    let matchLen = token & 15;
    if (matchLen === 15) { let b; do { b = data[i++]; matchLen += b; } while (b === 255); }
    matchLen += 4;
    for (let k = 0; k < matchLen; k++) out.push(out[out.length - offset]);
  }
  return Uint8Array.from(out);
}
function swapUuids(data, mapping) {
  let out = data;
  for (const [oldU, newU] of Object.entries(mapping)) {
    const oldB = enc.encode(oldU), newB = enc.encode(newU), parts = []; let i = 0;
    outer: while (i <= out.length - oldB.length) {
      for (let k = 0; k < oldB.length; k++) if (out[i + k] !== oldB[k]) { i++; continue outer; }
      parts.push(out.subarray(0, i), newB); out = out.subarray(i + oldB.length); i = 0;
    }
    parts.push(out); out = concat(parts);
  }
  return out;
}
const decLastNibble = (u) => u.slice(0, -1) + (parseInt(u.at(-1), 16) - 1).toString(16).toUpperCase();

function makeTextPair(tpl, note, f9, seed, measure) {
  const sizeCanvas = note.size * PT_TO_CANVAS;
  const textW = measure(note.text, note.size) * PT_TO_CANVAS;
  const contentW = textW * 1.04 + 2.0, contentH = sizeCanvas * CONTENT_H_RATIO;
  const posX = note.cx * PX_TO_CANVAS - textW / 2 - INSET;
  const posY = note.baseline * PX_TO_CANVAS - INSET - BASELINE_RATIO * sizeCanvas;
  const uuid = uuid5(`${seed} p${note.page} #${note.idx} ${note.text}`);
  const header = rebuild(tpl.textHeader, { 1: fBytes(1, enc.encode(uuid)), 9: fVarint(9, f9) });
  const body = tpl.textBody;
  const f32 = getBytes(body, 32), cont = getBytes(f32, 1);
  const raw = appleDecompress(getBytes(cont, 2));
  const run = getBytes(raw, 1), attrs = getBytes(run, 2);
  const [r, g, b] = resolveRgb(note.color);
  const colorMsg = concat([...(r ? [fFloat(1, r)] : []), fFloat(2, g), fFloat(3, b), fFloat(4, 1.0)]);
  const newAttrs = rebuild(attrs, { 3: fBytes(3, colorMsg), 40: fFloat(40, sizeCanvas) });
  const newRun = rebuild(run, { 1: fBytes(1, enc.encode(note.text)), 2: fBytes(2, newAttrs) });
  const newRaw = rebuild(raw, { 1: fBytes(1, newRun) });
  const newCont = rebuild(cont, { 2: fBytes(2, appleCompress(newRaw)) });
  const newF32 = rebuild(f32, { 1: fBytes(1, newCont),
    2: fBytes(2, concat([fFloat(1, contentW), fFloat(2, contentH)])) });
  const newF20 = rebuild(getBytes(body, 20),
    { 1: fBytes(1, concat([fFloat(1, posX), fFloat(2, posY)])) });
  const inner = getBytes(getBytes(body, 21), 2);
  const newInner = rebuild(inner,
    { 1: fFloat(1, contentW + 2 * INSET), 2: fFloat(2, contentH + 2 * INSET) });
  const newF21 = rebuild(getBytes(body, 21), { 2: fBytes(2, newInner) });
  const newBody = rebuild(body, { 1: fBytes(1, enc.encode(uuid)),
    20: fBytes(20, newF20), 21: fBytes(21, newF21), 32: fBytes(32, newF32) });
  return [header, fBytes(21, newBody)];
}

function makeStrokePair(tpl, hl, f9, seed) {
  // hl {page,y,x1,x2} 150dpi px，y=聲樂譜表中心；kind 7、f5=1、寬 34 canvas
  const x1 = hl.x1 * PX_TO_CANVAS, y = hl.y * PX_TO_CANVAS, x2 = hl.x2 * PX_TO_CANVAS;
  const n = Math.max(1, Math.round((x2 - x1) / 10));
  const xs = Array.from({ length: n + 1 }, (_, i) => x1 + (x2 - x1) * i / n);
  const parts = [enc.encode('vuA(v)A(S(uu))A(S(uuuu))')];
  const head = new DataView(new ArrayBuffer(1 + 2 + 4 + 4 + 2 + 2 * n + 4 + 8 + 4));
  let o = 0;
  head.setUint8(o, 0); o += 1; head.setUint16(o, 1, true); o += 2;
  head.setFloat32(o, 34.0, true); o += 4; head.setUint32(o, n + 1, true); o += 4;
  head.setUint16(o, 0, true); o += 2;
  for (let i = 0; i < n; i++) { head.setUint16(o, 1, true); o += 2; }
  head.setUint32(o, 1, true); o += 4;
  head.setFloat32(o, xs[0], true); head.setFloat32(o + 4, y, true); o += 8;
  head.setUint32(o, n, true); o += 4;
  parts.push(new Uint8Array(head.buffer));
  const segs = new DataView(new ArrayBuffer(16 * n));
  for (let i = 0; i < n; i++) {
    segs.setFloat32(i * 16, (xs[i] + xs[i + 1]) / 2, true);
    segs.setFloat32(i * 16 + 4, y, true);
    segs.setFloat32(i * 16 + 8, xs[i + 1], true);
    segs.setFloat32(i * 16 + 12, y, true);
  }
  parts.push(new Uint8Array(segs.buffer));
  const tplBody = concat(parts);
  const tplRec = concat([enc.encode('tpl\0'),
    (() => { const b = new Uint8Array(4);
      new DataView(b.buffer).setUint32(0, tplBody.length + 8, true); return b; })(), tplBody]);
  const uuid = uuid5(`${seed} highlight p${hl.page} #${hl.idx}`);
  const header = rebuild(tpl.strokeHeader, { 1: fBytes(1, enc.encode(uuid)), 9: fVarint(9, f9) });
  const body = rebuild(tpl.strokeBody,
    { 1: fBytes(1, enc.encode(uuid)), 2: fBytes(2, appleCompress(tplRec)) });
  return [header, fBytes(7, body)];
}

export async function buildGoodnotes({ pdfBytes, title, items, pageSizes,
                                       highlights = [], measure = estimateMeasure,
                                       thumbnailBytes = null }) {
  const tpl = { docUuid: TPL.docUuid, attDocUuid: TPL.attDocUuid, attFileUuid: TPL.attFileUuid,
    events: Object.fromEntries(Object.entries(TPL.events).map(([k, v]) => [k, b64d(v)])),
    textHeader: b64d(TPL.textHeader), textBody: b64d(TPL.textBody), schema: b64d(TPL.schema),
    strokeHeader: b64d(TPL.strokeHeader), strokeBody: b64d(TPL.strokeBody) };
  const nPages = pageSizes.length;
  const seed = await seedOf(pdfBytes, title);
  const newUuid = (tag) => uuid5(`${seed} ${tag}`);
  const docUuid = newUuid('document'), attDocUuid = newUuid('attachment-doc'),
        attFileUuid = newUuid('attachment-file');
  const pageUuids = [], paperUuids = [];
  for (let i = 0; i < nPages; i++) {
    let u = newUuid(`page ${i}`); if (u.endsWith('0')) u = u.slice(0, -1) + '1';
    pageUuids.push(u); paperUuids.push(newUuid(`paper ${i}`));
  }
  const baseMap = { [tpl.docUuid]: docUuid, [tpl.attDocUuid]: attDocUuid,
                    [tpl.attFileUuid]: attFileUuid };
  const events = [];
  { // f30 建文件
    const rec = swapUuids(tpl.events[30], baseMap);
    const body = getBytes(rec, 30);
    const fname = rebuild(getBytes(body, 2), { 1: fBytes(1, enc.encode(title + '.pdf')) });
    events.push(rebuild(rec, { 30: fBytes(30, rebuild(body, { 2: fBytes(2, fname) })) }));
  }
  { // f6 建附件
    const rec = swapUuids(tpl.events[6], baseMap);
    const body = rebuild(getBytes(rec, 6), { 5: fVarint(5, pdfBytes.length) });
    events.push(rebuild(rec, { 6: fBytes(6, body) }));
  }
  { // f2 建紙層 / 頁
    const paperTpl = tpl.events[2];
    const oldPaper = dec.decode(getBytes(paperTpl, 1));
    pageSizes.forEach((ps, i) => {
      const rec = swapUuids(paperTpl, { ...baseMap, [oldPaper]: paperUuids[i] });
      const body = rebuild(getBytes(rec, 2), {
        5: fVarint(5, i + 1),
        8: fBytes(8, concat([fFloat(1, ps.width * PT_TO_CANVAS),
                              fFloat(2, ps.height * PT_TO_CANVAS)])) });
      events.push(rebuild(rec, { 2: fBytes(2, body) }));
    });
  }
  { // f54 建頁 / 頁
    const linkTpl = tpl.events[54];
    const oldLink = dec.decode(getBytes(linkTpl, 1));
    const oldLinkPaper = dec.decode(getBytes(getBytes(getBytes(linkTpl, 54), 3), 1));
    const keyW = Math.max(1, String(nPages).length);
    for (let i = 0; i < nPages; i++) {
      const rec = swapUuids(linkTpl, { ...baseMap,
        [oldLink]: decLastNibble(pageUuids[i]), [oldLinkPaper]: paperUuids[i] });
      const body = getBytes(rec, 54);
      const key = rebuild(getBytes(body, 4),
        { 1: fBytes(1, enc.encode('4OMrc' + String(i + 1).padStart(keyW, '0'))) });
      events.push(rebuild(rec, { 54: fBytes(54, rebuild(body, { 4: fBytes(4, key) })) }));
    }
  }
  for (const typ of [105, 103]) if (tpl.events[typ])
    events.push(swapUuids(tpl.events[typ], baseMap));
  { // f31 標題
    const rec = swapUuids(tpl.events[31], baseMap);
    const body = getBytes(rec, 31);
    const titleMsg = rebuild(getBytes(body, 2), { 1: fBytes(1, enc.encode(title)) });
    events.push(rebuild(rec, { 31: fBytes(31, rebuild(body, { 2: fBytes(2, titleMsg) })) }));
  }
  // 事件 f11 唯一 + 序號嚴格遞增（CRITICAL 防呆）
  const seqBase = 1722721545888;
  const fixedEvents = events.map((rec, ei) => {
    const top = parseProto(rec);
    const typ = [...top.keys()].find((k) => k !== 1);
    const body = getBytes(rec, typ), bodyFields = parseProto(body);
    const repl = { 11: fBytes(11, enc.encode(newUuid(`event ${typ} ${ei}`))) };
    for (const sf of [14, 15, 16, 19]) {
      const v = bodyFields.get(sf)?.[0]?.value;
      if (typeof v === 'bigint' && v > 10n ** 12n && v < 10n ** 13n)
        repl[sf] = fVarint(sf, seqBase + ei);
    }
    return rebuild(rec, { [typ]: fBytes(typ, rebuild(body, repl)) });
  });

  const members = {};
  for (let p = 0; p < nPages; p++) {
    const recs = []; let f9 = 0;
    items.filter((it) => it.page === p).forEach((it, idx) => {
      recs.push(...makeTextPair(tpl, { ...it, idx }, ++f9, seed, measure));
    });
    highlights.filter((h) => h.page === p).forEach((h, idx) => {
      recs.push(...makeStrokePair(tpl, { ...h, idx }, ++f9, seed));
    });
    members[`notes/${pageUuids[p]}`] = records(recs);
  }
  members[`attachments/${attFileUuid}`] = pdfBytes;
  members['index.notes.pb'] = records(pageUuids.map((u) =>
    concat([fBytes(1, enc.encode(u)), fBytes(2, enc.encode(`notes/${u}`))])));
  members['index.attachments.pb'] = records([
    concat([fBytes(1, enc.encode(attDocUuid)),
            fBytes(2, enc.encode(`attachments/${attFileUuid}`))])]);
  members['index.search.pb'] = records([
    concat([fBytes(1, enc.encode(attDocUuid)),
            fBytes(2, enc.encode(`search/${attDocUuid}`)), fVarint(3, 1)])]);
  members[`search/${attDocUuid}`] = concat(pageSizes.map((_, i) =>
    concat([Uint8Array.from([4]), fVarint(2, i + 1), Uint8Array.from([0x1a, 0])])));
  members['index.events.pb'] = records(fixedEvents);
  members['document.info.pb'] = new Uint8Array(0);
  members['schema.pb'] = tpl.schema;
  // thumbnail：瀏覽器端由 pdf.js canvas 產生 JPEG 傳入；未傳入用 1×1 佔位
  members['thumbnail.jpg'] = thumbnailBytes || b64d(
    '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AvwH/2Q==');
  const order = ['document.info.pb', 'index.search.pb', 'index.notes.pb',
    `search/${attDocUuid}`, ...pageUuids.map((u) => `notes/${u}`),
    'index.events.pb', 'thumbnail.jpg', 'index.attachments.pb',
    `attachments/${attFileUuid}`, 'schema.pb'];
  validateGoodnotes(members, nPages, pageUuids);
  return zipWrite(members, order);
}

// 交付前防呆（同 pdf_to_goodnotes.py validate_members）
export function validateGoodnotes(members, nPages, pageUuids) {
  const errs = [];
  const readRecords = (data) => { const out = []; let i = 0;
    while (i < data.length) { let len = 0n, shift = 0n;
      while (true) { const b = data[i++]; len |= BigInt(b & 0x7f) << shift;
        if (!(b & 0x80)) break; shift += 7n; }
      out.push(data.subarray(i, i + Number(len))); i += Number(len); } return out; };
  const evs = readRecords(members['index.events.pb']);
  const f11s = [], seqs = [], byType = {};
  for (const rec of evs) {
    const top = parseProto(rec), typ = [...top.keys()].find((k) => k !== 1);
    const body = parseProto(getBytes(rec, typ));
    (byType[typ] ||= []).push(body);
    if (body.has(11)) f11s.push(dec.decode(body.get(11)[0].value));
    for (const sf of [14, 15, 16, 19]) { const v = body.get(sf)?.[0]?.value;
      if (typeof v === 'bigint' && v > 10n ** 12n && v < 10n ** 13n) seqs.push(Number(v)); }
  }
  if (new Set(f11s).size !== f11s.length) errs.push('event f11 duplicated');
  if (!seqs.every((v, i) => i === 0 || v > seqs[i - 1]))
    errs.push('event sequence not strictly increasing');
  if ((byType[54] || []).length !== nPages) errs.push('f54 count != pages');
  if ((byType[2] || []).length !== nPages) errs.push('f2 count != pages');
  const keys = (byType[54] || []).map((b) => dec.decode(getBytes(b.get(4)[0].value, 1)));
  if (new Set(keys).size !== keys.length || keys.join() !== [...keys].sort().join())
    errs.push('sort keys not unique/increasing');
  const pdfPages = (byType[2] || []).map((b) => Number(b.get(5)[0].value)).sort((a, b) => a - b);
  if (pdfPages.join() !== pageUuids.map((_, i) => i + 1).join()) errs.push('paper pdf pages');
  const idx = readRecords(members['index.notes.pb']).map((r) => dec.decode(getBytes(r, 1)));
  if (idx.join() !== pageUuids.join()) errs.push('index.notes != page uuids');
  for (const u of pageUuids) if (!members[`notes/${u}`]) errs.push(`missing notes/${u}`);
  if (errs.length) throw new Error('goodnotes validation failed: ' + errs.join('; '));
  return true;
}

// ---------- 三格式共用入口：水印底稿壓一次、校準跑一次 ----------
// formats: 子集 ['pdf','forscore','goodnotes']；回傳 {files:{pdf?,forscore?,goodnotes?}, items, report}
export async function annotateAllFormats({ PDFLib, fontkit, pdfBytes, fontBytes,
    watermarkBytes, annotations, masks = [], highlights = [], title = 'score',
    fileName = null, formats = ['pdf', 'forscore', 'goodnotes'],
    watermark = true, thumbnailBytes = null, dpi = 150, subsetFont = null }) {
  const { annotatePdf, bakeWatermark } = await import('./annotate-core.js');
  const basePdf = watermark && watermarkBytes
    ? await bakeWatermark({ PDFLib, pdfBytes, watermarkBytes }) : pdfBytes;
  const { pdfBytes: outPdf, items, report } = await annotatePdf({
    PDFLib, fontkit, pdfBytes: basePdf, fontBytes, watermarkBytes: null,
    annotations, masks, watermark: false, dpi, subsetFont });
  report.watermark = Boolean(watermark && watermarkBytes);
  const doc = await PDFLib.PDFDocument.load(basePdf);
  const pageSizes = doc.getPages().map((p) => p.getSize());
  const fkFont = fontkit.create(new Uint8Array(fontBytes));
  const measure = (text, size) =>
    fkFont.layout(text).advanceWidth / fkFont.unitsPerEm * size;
  const files = {};
  if (formats.includes('pdf')) files.pdf = outPdf;
  if (formats.includes('forscore'))
    files.forscore = await buildForscore({ pdfBytes: basePdf, title, fileName,
      items, pageSizes, highlights, measure, dpi });
  if (formats.includes('goodnotes'))
    files.goodnotes = await buildGoodnotes({ pdfBytes: basePdf, title,
      items, pageSizes, highlights, measure, thumbnailBytes });
  return { files, items, report, pageSizes };
}
