// Mr. K Scores 交譜表單後端（Cloudflare Pages Function）
// 收 multipart 表單 + PDF 附件，經 Resend API 寄到 hello@mrkscores.com
// （Cloudflare Email Routing 轉寄至個人信箱）。
// 環境變數：RESEND_API_KEY（必填，CF Pages Settings > Variables and secrets）
//           RESEND_FROM（選填，正式/測試環境已設
//           '凱爺抄譜 Mr. K Scores <hello@mrkscores.com>'；未設時 fallback
//           onboarding@resend.dev）

// Resend 網域 mrkscores.com 已於 2026-12-24 驗證通過（DKIM/SPF/DMARC），
// 測試交譜信已實測寄達，故收件改為公開客服信箱 hello@mrkscores.com，
// 不再寄舊的 mrkscores@gmail.com。
const TO = 'hello@mrkscores.com';
const MAX_BYTES = 25 * 1024 * 1024;

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

function page(title, body, status = 200) {
  return new Response(
    `<!DOCTYPE html><html lang="zh-Hant"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>` +
    `<style>body{font-family:system-ui,-apple-system,"PingFang TC","Microsoft JhengHei",sans-serif;` +
    `background:#f7f1e3;color:#14342b;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px}` +
    `.card{background:#fffdf6;border:1px solid #e3d5b8;border-radius:20px;padding:36px 32px;max-width:480px;` +
    `text-align:center;box-shadow:0 12px 40px rgba(20,52,43,.12)}h1{font-size:24px;margin:0 0 14px}` +
    `p{line-height:1.8;margin:0 0 22px;color:#43564d}a{display:inline-block;background:#14342b;color:#f0d48a;` +
    `text-decoration:none;padding:12px 26px;border-radius:999px;font-weight:700}</style></head>` +
    `<body><div class="card"><h1>${esc(title)}</h1><p>${body}</p>` +
    `<a href="/">回凱爺抄譜</a></div></body></html>`,
    { status, headers: { 'content-type': 'text/html; charset=utf-8' } }
  );
}

function toBase64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

export async function onRequestPost({ request, env }) {
  if (!env.RESEND_API_KEY) {
    return page('交譜暫時無法送出', '凱爺的收譜信箱正在整理，請稍後再試，或直接寄到 hello@mrkscores.com。', 503);
  }

  let form;
  try {
    form = await request.formData();
  } catch {
    return page('表單讀取失敗', '請回到上一頁重新送出，或直接寄到 hello@mrkscores.com。', 400);
  }

  // Honeypot：真人看不到的欄位，有值就是機器人，假裝成功不寄信
  if (form.get('_honeypot')) {
    return page('譜收到了', '凱爺會先回信確認工錢與交期，確認後才開抄。');
  }

  const get = k => String(form.get(k) ?? '').trim();
  const name = get('稱呼');
  const email = get('email');
  const note = get('附註');
  const replyLang = get('回信語言');
  const lyricLang = get('歌詞語言');
  const annoLang = get('標注語言');
  const plan = get('交付方案');
  const estimate = get('預估工錢');
  const fileNameMeta = get('樂譜檔案');
  const pages = get('頁數');
  const subject = get('_subject') || '交譜給凱爺';

  if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return page('還差一點資料', '請填好稱呼與正確的 email，凱爺才回得了信。', 400);
  }
  if (name.length > 100 || email.length > 200 || note.length > 5000) {
    return page('內容太長了', '附註請縮短一點，或直接寄到 hello@mrkscores.com。', 400);
  }

  const file = form.get('attachment');
  const attachments = [];
  if (file && typeof file === 'object' && file.size > 0) {
    if (file.size > MAX_BYTES) {
      return page('樂譜檔案太大', '附檔上限 25MB。檔案超過的話，請用自己的信箱寄到 hello@mrkscores.com。', 413);
    }
    const buf = await file.arrayBuffer();
    const head = new Uint8Array(buf.slice(0, 5));
    const isPdf = head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46; // %PDF
    if (!isPdf) {
      return page('檔案格式不對', '請附上樂譜 PDF，或直接寄到 hello@mrkscores.com。', 400);
    }
    attachments.push({
      filename: (file.name || 'score.pdf').replace(/[^\w.\-()\u4e00-\u9fff ]/g, '_'),
      content: toBase64(buf),
    });
  }

  const rows = [
    ['稱呼', name], ['email', email], ['回信語言', replyLang],
    ['歌詞語言', lyricLang], ['標注語言', annoLang], ['交付方案', plan],
    ['預估工錢', estimate], ['樂譜檔案', fileNameMeta], ['頁數', pages],
    ['附註', note],
  ].filter(([, v]) => v);
  const html = '<h2>交譜給凱爺</h2><table cellpadding="6" style="border-collapse:collapse">' +
    rows.map(([k, v]) => `<tr><td style="border:1px solid #ddd;background:#f7f1e3"><b>${esc(k)}</b></td>` +
      `<td style="border:1px solid #ddd">${esc(v).replace(/\n/g, '<br>')}</td></tr>`).join('') +
    '</table>';
  const text = rows.map(([k, v]) => `${k}：${v}`).join('\n');

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: env.RESEND_FROM || '凱爺抄譜 Mr. K Scores <onboarding@resend.dev>',
      to: [TO],
      reply_to: email,
      subject,
      html,
      text,
      attachments,
    }),
  });

  if (!res.ok) {
    return page('交譜暫時無法送出', '請稍後再試一次，或直接寄到 hello@mrkscores.com，凱爺一樣收得到。', 502);
  }

  return page('譜收到了，凱爺親自收', '他會先回信確認工錢與交期，確認後才開抄；抄好寄回你的信箱。記得留意垃圾郵件匣，凱爺的信有時會躲在那裡。');
}

export async function onRequestGet() {
  return page('凱爺抄譜', '交譜請從主頁表單送出。', 405);
}
