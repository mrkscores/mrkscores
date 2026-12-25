// 凱爺抄譜統一信件卡片：所有寄給客人的信都用這張深綠金字卡
// （完成通知、驗證碼、客服確認信…）。純文字版由呼叫端照常附上。
export const esc = s => String(s ?? '').replace(/[&<>\"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// opts: { heading, paragraphs: [..], bigCode, button: {label, url}, note, noteUrl, sign }
export function cardEmail({ heading, paragraphs = [], bigCode = null, button = null, note = null, noteUrl = null, sign = '凱爺抄譜 Mr. K Scores', avatarUrl = 'https://mrkscores.com/assets/kaiye-avatar.gif' }) {
  const paras = paragraphs.map(p =>
    `<p style="font-size:16px;line-height:1.7;color:#e8dfc8;margin:8px 0 0">${esc(p)}</p>`).join('\n');
  const code = bigCode ? `
<p style="text-align:center;margin:26px 0 6px"><span style="display:inline-block;background:rgba(240,212,138,.12);border:1.5px solid #c9a227;border-radius:16px;padding:14px 30px;font-size:36px;font-weight:900;letter-spacing:.28em;color:#f0d48a">${esc(bigCode)}</span></p>` : '';
  const btn = button ? `
<p style="text-align:center;margin:28px 0 8px">
<a href="${esc(button.url)}" style="display:inline-block;background:#c9a227;color:#123a2b;font-size:18px;font-weight:900;text-decoration:none;padding:16px 34px;border-radius:999px">${esc(button.label)}</a>
</p>` : '';
  const noteHtml = note ? `
<p style="font-size:13px;line-height:1.6;color:#b9c9ba;margin:18px 0 0">${esc(note)}${noteUrl ? `<br>
<a href="${esc(noteUrl)}" style="color:#f0d48a;word-break:break-all">${esc(noteUrl)}</a>` : ''}</p>` : '';
  return `<!doctype html><html><body style="margin:0;background:#f5f1e4;font-family:-apple-system,'PingFang TC','Microsoft JhengHei',sans-serif">
<div style="max-width:560px;margin:0 auto;padding:36px 22px">
<div style="background:#123a2b;border-radius:20px;padding:30px 28px;color:#f7efdb">
<table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse"><tr>
<td style="vertical-align:middle;padding-right:14px"><img src="${esc(avatarUrl)}" width="56" height="56" alt="凱爺" style="display:block;width:56px;height:56px;border-radius:50%"></td>
<td style="vertical-align:middle"><div style="font-size:15px;letter-spacing:.14em;color:#f0d48a;font-weight:800">凱爺抄譜 MR. K SCORES</div></td>
</tr></table>
<h1 style="font-size:25px;line-height:1.35;margin:14px 0 6px;color:#f7efdb">${esc(heading)}</h1>
${paras}${code}${btn}${noteHtml}
<p style="font-size:15px;color:#e8dfc8;margin:26px 0 0">${esc(sign)}</p>
</div></div></body></html>`;
}
