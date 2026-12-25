// 凱爺抄譜後端核心：排版校準（collision_fix.py 移植）＋像素自檢＋PDF 生成（含水印）
// 純 JS、零外部依賴注入：PDFLib / fontkit / 字型 bytes / 水印 bytes 由呼叫端提供，
// 同一份程式在 Cloudflare Pages Function 與本地 Node 驗證共用，保證結果一致。
//
// 輸入 annotations：[{page(0起), cx, baseline, text, size(pt), color:'blue'|'green'|'note'|[r,g,b],
//                    anchorCx?, anchorBaseline?}] 座標為 dpi 像素（預設 150），cx=原文中心、baseline=文字基線
// 輸入 masks：[{page, width, height, data}] data=Uint8Array bitpacked（1=墨跡，row-major，MSB first）
//   墨跡遮罩由前端 pdf.js 渲染原譜產生（Workers 無 PDF 光柵化器）；無遮罩時跳過校準、只生成。
// 自檢報告的 ink 為「文字框內原譜墨跡像素」（與本地 collision_fix 同定義）；
// 字形像素級壓墨需光柵化成品，前端 pdf.js 渲染後可再驗（本地 verify_annotations.py 同法）。

export const BLUE = [0, 0.56, 0.96];
export const GREEN = [0, 0.75, 0];
const COLORS = { blue: BLUE, green: GREEN, note: BLUE };

function resolveColor(c) {
  if (Array.isArray(c)) return c;
  return COLORS[c] || BLUE;
}

// ---- 墨跡遮罩 + 積分圖（O(1) 框內墨跡查詢） ----
export class InkMask {
  constructor(width, height, bitpacked) {
    this.w = width; this.h = height;
    const stride = width + 1;
    this.integral = new Uint32Array(stride * (height + 1));
    for (let y = 0; y < height; y++) {
      let rowSum = 0;
      const srcRow = y * width;
      for (let x = 0; x < width; x++) {
        const bit = srcRow + x;
        if ((bitpacked[bit >> 3] >> (7 - (bit & 7))) & 1) rowSum++;
        this.integral[(y + 1) * stride + x + 1] =
          this.integral[y * stride + x + 1] + rowSum;
      }
    }
    this.stride = stride;
  }
  count(x0, y0, x1, y1) {
    x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0));
    x1 = Math.min(this.w, Math.ceil(x1)); y1 = Math.min(this.h, Math.ceil(y1));
    if (x1 <= x0 || y1 <= y0) return 99999;
    const s = this.stride, I = this.integral;
    return I[y1 * s + x1] - I[y0 * s + x1] - I[y1 * s + x0] + I[y0 * s + x0];
  }
}

// ---- 排版校準：collision_fix.py 同成本函數 ----
// cost = ink*10 + clash*5 + |dx|*4 + |dy|*1.5 + edgePenalty（置中優先於避碰）
export function calibrate(items, masks, measure, dpi = 150) {
  const PX = 72 / dpi;
  const bbox = (it, cx, baseline) => {
    const w = measure(it.text, it.size) / PX;
    return [cx - w / 2, baseline - it.size * 1.8, cx + w / 2, baseline + it.size * 0.4];
  };
  const inkCount = (it, box) => {
    const m = masks[it.page];
    if (!m) return 0;
    return m.count(box[0] - 2, box[1] - 2, box[2] + 2, box[3] + 2);
  };
  const overlap = (a, b) =>
    Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) *
    Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  const edgePenalty = (it, cx, baseline) => {
    const m = masks[it.page];
    if (!m) return 0;
    const box = bbox(it, cx, baseline);
    const margin = Math.min(box[0], box[1], m.w - box[2], m.h - box[3]);
    return margin < 16 ? 1000 : 0;
  };
  const evaluate = (it, cx, baseline, others) => {
    const box = bbox(it, cx, baseline);
    let clash = 0;
    for (const o of others) clash += overlap(box, o);
    return [inkCount(it, box), clash];
  };

  for (const it of items) {
    it.anchorCx = it.anchorCx ?? it.cx;
    it.anchorBaseline = it.anchorBaseline ?? it.baseline;
  }
  let inkBefore = 0;
  const moved = [];
  for (let pass = 0; pass < 4; pass++) {
    let changed = false;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (!masks[it.page]) continue;
      const others = items
        .filter((o, j) => j !== i && o.page === it.page)
        .map((o) => bbox(o, o.cx, o.baseline));
      const [ink0, clash0] = evaluate(it, it.cx, it.baseline, others);
      if (pass === 0) inkBefore += ink0;
      if (ink0 <= 5 && clash0 === 0 && edgePenalty(it, it.cx, it.baseline) === 0) continue;
      let best = {
        cost: ink0 * 10 + clash0 * 5 +
          Math.abs(it.cx - it.anchorCx) * 4 +
          Math.abs(it.baseline - it.anchorBaseline) * 1.5 +
          edgePenalty(it, it.cx, it.baseline),
        dx: 0, dy: 0, ink: ink0,
      };
      for (let dy = -84; dy <= 84; dy += 2) {
        for (let dx = -128; dx <= 128; dx += 4) {
          if (dx === 0 && dy === 0) continue;
          const [ink, clash] = evaluate(it, it.cx + dx, it.baseline + dy, others);
          const cost = ink * 10 + clash * 5 +
            Math.abs(it.cx + dx - it.anchorCx) * 4 +
            Math.abs(it.baseline + dy - it.anchorBaseline) * 1.5 +
            edgePenalty(it, it.cx + dx, it.baseline + dy);
          if (cost < best.cost) best = { cost, dx, dy, ink };
        }
      }
      if (best.dx || best.dy) {
        moved.push({ page: it.page + 1, text: it.text, from: [it.cx, it.baseline],
                     to: [it.cx + best.dx, it.baseline + best.dy], inkFrom: ink0, inkTo: best.ink });
        it.cx += best.dx; it.baseline += best.dy;
        changed = true;
      }
    }
    if (!changed) break;
  }

  // 貼邊內移（文字框距頁緣 <48px 往內移至 48px，零碰撞才移）
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const m = masks[it.page];
    if (!m) continue;
    const box = bbox(it, it.cx, it.baseline);
    let dx = 0;
    if (box[0] < 48) dx = Math.floor(48 - box[0]);
    else if (box[2] > m.w - 48) dx = -Math.floor(box[2] - (m.w - 48));
    if (!dx) continue;
    const others = items
      .filter((o, j) => j !== i && o.page === it.page)
      .map((o) => bbox(o, o.cx, o.baseline));
    const [ink, clash] = evaluate(it, it.cx + dx, it.baseline, others);
    if (ink <= 5 && clash === 0) {
      moved.push({ page: it.page + 1, text: it.text + '（貼邊內移）',
                   from: [it.cx, it.baseline], to: [it.cx + dx, it.baseline], inkFrom: ink, inkTo: ink });
      it.cx += dx;
    }
  }

  // 自檢統計
  let inkAfter = 0;
  const remaining = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (!masks[it.page]) continue;
    const others = items
      .filter((o, j) => j !== i && o.page === it.page)
      .map((o) => bbox(o, o.cx, o.baseline));
    const [ink, clash] = evaluate(it, it.cx, it.baseline, others);
    inkAfter += ink;
    if (ink > 20 || clash > 0) remaining.push({ page: it.page + 1, text: it.text, ink, clash: Math.round(clash) });
  }
  const dxs = items.map((it) => Math.abs(it.cx - it.anchorCx));
  return {
    inkBefore, inkAfter, moved, remaining,
    dxMean: dxs.length ? +(dxs.reduce((a, b) => a + b, 0) / dxs.length).toFixed(1) : 0,
    dxMax: dxs.length ? Math.max(...dxs) : 0,
    dxOver40: dxs.filter((d) => d > 40).length,
  };
}

// ---- 水印底稿：商用先壓入底稿，三格式共用同一份（刪不掉） ----
export async function bakeWatermark({ PDFLib, pdfBytes, watermarkBytes }) {
  const { PDFDocument } = PDFLib;
  const doc = await PDFDocument.load(pdfBytes);
  const wmImage = await doc.embedPng(watermarkBytes);
  for (const page of doc.getPages()) {
    const { width, height } = page.getSize();
    const wmW = width * 0.12, wmH = wmW * (wmImage.height / wmImage.width);
    const margin = width * 0.018;
    page.drawImage(wmImage, { x: width - margin - wmW, y: margin, width: wmW, height: wmH });
  }
  return doc.save();
}

// ---- 主流程：校準 + 生成成品 PDF + 自檢報告 ----
export async function annotatePdf({ PDFLib, fontkit, pdfBytes, fontBytes, watermarkBytes,
                                    annotations, masks = [], watermark = true, dpi = 150,
                                    subsetFont = null }) {
  const { PDFDocument, rgb } = PDFLib;
  const doc = await PDFDocument.load(pdfBytes);
  doc.registerFontkit(fontkit);

  // 缺字檢查必須在切字之前、用完整字型做（簡體須 Noto Sans SC、繁體 NotoSansTC，
  // 選錯字型在此擋下）；順序不可顛倒，否則子集缺字會被誤判成字型本身缺字。
  const fkFont = fontkit.create(new Uint8Array(fontBytes));
  const missingGlyphs = [];
  for (const it of annotations) {
    for (const ch of it.text) {
      if (!fkFont.hasGlyphForCodePoint(ch.codePointAt(0))) missingGlyphs.push(ch);
    }
  }

  // 字型子集（2026-12-23 定案）：呼叫端注入 subsetFont（管理員工具 lazy-load
  // harfbuzz WASM，見 assets/admin-tools/font-subset.js）時，先切到只剩標注用字
  // 再嵌入，成品約 6.58MB→142KB、像素差 0。@pdf-lib/fontkit subset:true 對
  // Noto Sans CJK 會掉複合字形，禁用；一律 subset:false 嵌入（子集或全字型）。
  // 防呆：切字任何失敗或子集缺字 → fallback 全字型嵌入並在報告標示，絕不掉字。
  // 未注入 subsetFont（伺服器端 Function）維持原全嵌入行為。
  let embedBytes = fontBytes;
  const fontSubset = { applied: false, fallback: false, reason: null,
                       fontBytesBefore: fontBytes.length, fontBytesAfter: fontBytes.length, ms: 0 };
  if (subsetFont) {
    const t0 = Date.now();
    try {
      const text = annotations.map((a) => a.text).join('');
      const sub = await subsetFont(fontBytes, text);
      const subBytes = sub instanceof Uint8Array ? sub : new Uint8Array(sub);
      if (!subBytes.length || subBytes.length >= fontBytes.length)
        throw new Error(`subset size invalid: ${subBytes.length}`);
      // 子集完整性驗證：完整字型有的字，子集必須全有，缺一即 fallback
      const subFont = fontkit.create(subBytes);
      for (const ch of new Set(text)) {
        const cp = ch.codePointAt(0);
        if (fkFont.hasGlyphForCodePoint(cp) && !subFont.hasGlyphForCodePoint(cp))
          throw new Error(`subset missing glyph U+${cp.toString(16).toUpperCase()}`);
      }
      embedBytes = subBytes;
      fontSubset.applied = true;
      fontSubset.fontBytesAfter = subBytes.length;
    } catch (e) {
      embedBytes = fontBytes;
      fontSubset.fallback = true;
      fontSubset.reason = String((e && e.message) || e);
      fontSubset.fontBytesAfter = fontBytes.length;
    }
    fontSubset.ms = Date.now() - t0;
  }
  const font = await doc.embedFont(embedBytes, { subset: false });

  const maskMap = {};
  for (const m of masks) maskMap[m.page] = new InkMask(m.width, m.height, m.data);
  const items = annotations.map((a) => ({ ...a }));
  const measure = (text, size) => font.widthOfTextAtSize(text, size);
  const report = calibrate(items, maskMap, measure, dpi);

  const PX = 72 / dpi;
  const pages = doc.getPages();
  let wmImage = null;
  if (watermark && watermarkBytes) wmImage = await doc.embedPng(watermarkBytes);
  for (const page of pages) {
    if (!wmImage) break;
    const { width, height } = page.getSize();
    const wmW = width * 0.12;
    const wmH = wmW * (wmImage.height / wmImage.width);
    const margin = width * 0.018;
    // 水印 PNG 本身已含 37% alpha，直接貼、不疊加透明度（與本地一致）
    page.drawImage(wmImage, { x: width - margin - wmW, y: margin, width: wmW, height: wmH });
  }
  for (const it of items) {
    const page = pages[it.page];
    if (!page) throw new Error(`annotation page ${it.page} out of range`);
    const { height } = page.getSize();
    const tw = measure(it.text, it.size);
    const [r, g, b] = resolveColor(it.color);
    page.drawText(it.text, {
      x: it.cx * PX - tw / 2,
      y: height - it.baseline * PX,
      size: it.size, font, color: rgb(r, g, b),
    });
  }
  const outBytes = await doc.save();
  const counts = { blue: 0, green: 0, note: 0, other: 0 };
  for (const it of items) counts[COLORS[it.color] ? it.color : 'other']++;
  return {
    pdfBytes: outBytes,
    items,
    report: {
      pages: pages.length,
      annotations: items.length,
      counts,
      watermark: Boolean(wmImage),
      missingGlyphs: [...new Set(missingGlyphs)],
      fontSubset,
      inkBefore: report.inkBefore,
      inkAfter: report.inkAfter,
      movedCount: report.moved.length,
      moved: report.moved,
      remaining: report.remaining,
      dxMean: report.dxMean, dxMax: report.dxMax, dxOver40: report.dxOver40,
      pass: report.remaining.length === 0 && missingGlyphs.length === 0,
    },
  };
}
