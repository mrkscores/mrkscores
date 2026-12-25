// 凱爺抄譜管理員工具：瀏覽器端字型子集（harfbuzz WASM）
// 用途：生成 PDF 前先把字型切到只剩標注用到的字，再以 pdf-lib embedFont
// {subset:false} 嵌入，成品由約 6.58MB 降至約 142KB（2026-12-23 Franco 實測：
// 150dpi 像素差 0、文字逐字一致、glyf TrueType）。fontkit/pdf-lib subset:true
// 對 Noto Sans CJK 會掉複合字形，禁用，改走本模組。
//
// WASM：官方 harfbuzzjs 0.10.3 的 hb-subset.wasm（MIT，見 LICENSE-harfbuzz.txt），
// 只在管理員工具生成時 lazy-load，客人端頁面不載入。
// 膠水邏輯參考 harfbuzzjs 官方 examples 與 subset-font（BSD-3-Clause）的呼叫順序自寫。
//
// 用法：
//   const subsetFont = await createFontSubsetter(wasmBytes);
//   annotateAllFormats({ ..., subsetFont })
// subsetFont(fontBytes, text) 回傳子集字型 Uint8Array；任何失敗 throw，
// 由 annotate-core 的 fallback 接手全字型嵌入（絕不掉字）。

export async function createFontSubsetter(wasmBytes) {
  const { instance } = await WebAssembly.instantiate(wasmBytes, {});
  const ex = instance.exports;
  if (!ex.memory || !ex.malloc || !ex.hb_subset_or_fail)
    throw new Error('hb-subset.wasm exports incomplete');

  return function subsetFont(fontBytes, text) {
    const src = fontBytes instanceof Uint8Array ? fontBytes : new Uint8Array(fontBytes);
    if (!src.length) throw new Error('fontBytes empty');
    const codePoints = new Set();
    for (const ch of String(text || '')) codePoints.add(ch.codePointAt(0));
    if (!codePoints.size) throw new Error('subset text empty');

    let fontBuffer = 0, blob = 0, face = 0, input = 0, subset = 0, resultBlob = 0;
    try {
      fontBuffer = ex.malloc(src.length);
      if (!fontBuffer) throw new Error('hb malloc failed');
      // malloc 可能觸發 memory growth，view 必須在配置後重建
      new Uint8Array(ex.memory.buffer).set(src, fontBuffer);
      // HB_MEMORY_MODE_WRITABLE = 2
      blob = ex.hb_blob_create(fontBuffer, src.length, 2, 0, 0);
      face = ex.hb_face_create(blob, 0);
      ex.hb_blob_destroy(blob); blob = 0;
      if (!face) throw new Error('hb_face_create failed');

      input = ex.hb_subset_input_create_or_fail();
      if (!input) throw new Error('hb_subset_input_create_or_fail failed');
      const unicodeSet = ex.hb_subset_input_unicode_set(input);
      for (const cp of codePoints) ex.hb_set_add(unicodeSet, cp);

      subset = ex.hb_subset_or_fail(face, input);
      if (!subset) throw new Error('hb_subset_or_fail returned null');

      resultBlob = ex.hb_face_reference_blob(subset);
      const offset = ex.hb_blob_get_data(resultBlob, 0);
      const length = ex.hb_blob_get_length(resultBlob);
      if (!offset || !length) throw new Error('hb subset result empty');
      // 複製出來再釋放；view 同樣重建以防 growth
      return new Uint8Array(ex.memory.buffer, offset, length).slice();
    } finally {
      if (resultBlob) ex.hb_blob_destroy(resultBlob);
      if (subset) ex.hb_face_destroy(subset);
      if (input) ex.hb_subset_input_destroy(input);
      if (face) ex.hb_face_destroy(face);
      if (blob) ex.hb_blob_destroy(blob);
      if (fontBuffer) ex.free(fontBuffer);
    }
  };
}
