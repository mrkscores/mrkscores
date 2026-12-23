// Mr. K Scores 後端標注端點：排版校準＋像素自檢＋PDF 生成（含水印）
// POST /api/annotate  header: x-proxy-token: <ANNOTATE_TOKEN 或 SPARK_PROXY_TOKEN>
// body JSON: {
//   pdf_base64,                       // 原譜 PDF
//   font: 'sc' | 'tc',                // 標注語言字型（簡體 SC / 繁體 TC，選錯會缺字）
//   annotations: [{page,cx,baseline,text,size,color}],  // 座標 150dpi px，cx=原文中心
//   masks: [{page,width,height,data_base64}],           // 原譜墨跡遮罩 bitpacked，前端 pdf.js 產生
//   watermark: true, dpi: 150
// }
// 回傳 JSON: { pdf_base64, report }  report 含 inkBefore/After、moved、remaining、dx 統計、pass
//
// 字型來源（不進 function bundle）：
//   1. R2 binding FONTS 的 NotoSansSC-Regular.ttf / NotoSansTC-Regular.ttf（建議）
//   2. 靜態資產 /assets/fonts/NotoSans{SC,TC}-Regular.ttf
//   3. env FONT_SC_URL / FONT_TC_URL
// 水印：靜態資產 /assets/watermark-mrk.png（37% alpha 已烘入 PNG）

import { PDFLib, fontkit } from '../_lib/vendor.js';
import { annotatePdf } from '../_lib/annotate-core.js';

const MAX_BODY = 40 * 1024 * 1024;
const FONT_FILES = { sc: 'NotoSansSC-Regular.ttf', tc: 'NotoSansTC-Regular.ttf' };

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status, headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}
function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function bytesToB64(bytes) {
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

async function loadFont(env, request, kind) {
  const file = FONT_FILES[kind];
  if (env.FONTS) {
    const obj = await env.FONTS.get(file);
    if (obj) return new Uint8Array(await obj.arrayBuffer());
  }
  if (env.ASSETS) {
    const res = await env.ASSETS.fetch(new URL(`/assets/fonts/${file}`, request.url));
    if (res.ok) return new Uint8Array(await res.arrayBuffer());
  }
  const url = kind === 'sc' ? env.FONT_SC_URL : env.FONT_TC_URL;
  if (url) {
    const cache = caches.default;
    let res = await cache.match(url);
    if (!res) {
      res = await fetch(url);
      if (res.ok) await cache.put(url, res.clone());
    }
    if (res.ok) return new Uint8Array(await res.arrayBuffer());
  }
  return null;
}

export async function onRequestPost({ request, env }) {
  const expected = env.ANNOTATE_TOKEN || env.SPARK_PROXY_TOKEN;
  if (!expected) return json({ error: 'annotate not configured' }, 503);
  if (!timingSafeEqual(request.headers.get('x-proxy-token') || '', expected)) {
    return json({ error: 'unauthorized' }, 401);
  }
  if (Number(request.headers.get('content-length') || 0) > MAX_BODY) {
    return json({ error: 'body too large' }, 413);
  }
  let body;
  try { body = await request.json(); } catch { return json({ error: 'invalid json' }, 400); }
  if (!body.pdf_base64 || !Array.isArray(body.annotations)) {
    return json({ error: 'pdf_base64 and annotations required' }, 400);
  }
  const kind = body.font === 'tc' ? 'tc' : 'sc';
  const fontBytes = await loadFont(env, request, kind);
  if (!fontBytes) return json({ error: `font ${kind} not available (R2 FONTS / assets/fonts / FONT_${kind.toUpperCase()}_URL)` }, 503);

  let watermarkBytes = null;
  if (body.watermark !== false && env.ASSETS) {
    const res = await env.ASSETS.fetch(new URL('/assets/watermark-mrk.png', request.url));
    if (res.ok) watermarkBytes = new Uint8Array(await res.arrayBuffer());
  }
  try {
    const { pdfBytes, report } = await annotatePdf({
      PDFLib, fontkit,
      pdfBytes: b64ToBytes(body.pdf_base64),
      fontBytes, watermarkBytes,
      annotations: body.annotations,
      masks: (body.masks || []).map((m) => ({ ...m, data: b64ToBytes(m.data_base64) })),
      watermark: body.watermark !== false,
      dpi: body.dpi || 150,
    });
    return json({ pdf_base64: bytesToB64(pdfBytes), report });
  } catch (e) {
    return json({ error: String(e && e.message || e) }, 500);
  }
}

export async function onRequestGet({ env }) {
  return json({
    ok: true, endpoint: 'annotate',
    configured: Boolean(env.ANNOTATE_TOKEN || env.SPARK_PROXY_TOKEN),
    fontSource: env.FONTS ? 'r2' : 'assets-or-url',
  });
}
