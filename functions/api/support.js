// 客服專區：客人留言 -> 寄到 hello@mrkscores.com（轉寄老闆信箱），reply-to 客人信箱；
// 同時自動回覆客人「收到，一個工作日內回覆」。防刷：honeypot + IP 限流 5/時。
import { json, ensureSchema } from '../_lib/platform.js';
import { cardEmail } from '../_lib/email-card.js';

const CATS = { pay: '付款問題', order: '訂單問題', score: '樂譜問題', other: '其他' };
const AUTO = {
  tc: { s: '凱爺抄譜｜收到你的訊息了', b: (n) => `${n}，你好：\n\n你的訊息凱爺收到了。客服會在一個工作日以內回覆並處理你的問題，請留意這個信箱。\n\n— 凱爺抄譜 Mr. K Scores` },
  sc: { s: '凯爷抄谱｜收到你的讯息了', b: (n) => `${n}，你好：\n\n你的讯息凯爷收到了。客服会在一个工作日以内回复并处理你的问题，请留意这个邮箱。\n\n— 凯爷抄谱 Mr. K Scores` },
  en: { s: 'Mr. K Scores｜We got your message', b: (n) => `Hi ${n},\n\nWe received your message. Support will reply within one business day — keep an eye on this inbox.\n\n— Mr. K Scores` },
};

async function sendMail(env, { to, replyTo, subject, text, html }) {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: env.RESEND_FROM || '凱爺抄譜 Mr. K Scores <hello@mrkscores.com>',
      to: [to], ...(replyTo ? { reply_to: replyTo } : {}), subject, text, ...(html ? { html } : {}),
    }),
  });
  return res.ok;
}

export async function onRequestPost({ request, env }) {
  if (!env.RESEND_API_KEY) return json({ error: 'mail_unavailable' }, 503);
  let body;
  try { body = await request.json(); } catch { return json({ error: 'bad_request' }, 400); }
  if (body._honeypot) return json({ ok: true }); // 機器人：假裝成功
  const name = String(body.name || '').trim().slice(0, 60);
  const email = String(body.email || '').trim().toLowerCase().slice(0, 120);
  const cat = CATS[body.category] ? body.category : 'other';
  const message = String(body.message || '').trim().slice(0, 4000);
  const lang = AUTO[body.lang] ? body.lang : 'tc';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return json({ error: 'bad_email' }, 400);
  if (message.length < 5) return json({ error: 'too_short' }, 400);

  if (env.DB) {
    try {
      await ensureSchema(env.DB);
      const ip = request.headers.get('cf-connecting-ip') || '';
      if (ip) {
        const now = Date.now();
        const row = await env.DB.prepare('SELECT COUNT(*) AS c FROM rate_hits WHERE bucket=? AND created>?')
          .bind('support:' + ip, now - 3600e3).first();
        if ((row?.c || 0) >= 5) return json({ error: 'rate_limited' }, 429);
        await env.DB.prepare('INSERT INTO rate_hits(bucket,created) VALUES(?,?)').bind('support:' + ip, now).run();
      }
    } catch { /* 限流失敗不擋客人 */ }
  }

  const who = name || email;
  const sent = await sendMail(env, {
    to: 'hello@mrkscores.com', replyTo: email,
    subject: `[客服] ${CATS[cat]}｜${who}`,
    text: `客人：${who} <${email}>\n分類：${CATS[cat]}\n語言：${lang}\n\n${message}\n\n— 直接回覆這封信就會寄到客人信箱`,
  }).catch(() => false);
  if (!sent) return json({ error: 'send_failed' }, 502);
  // 自動回覆失敗不影響主信已送達
  await sendMail(env, { to: email, replyTo: 'hello@mrkscores.com', subject: AUTO[lang].s, text: AUTO[lang].b(who),
    html: cardEmail({ heading: AUTO[lang].s.split('｜')[1] || AUTO[lang].s,
      paragraphs: AUTO[lang].b(who).split('\n\n').slice(0, -1),
      sign: lang === 'en' ? 'Mr. K Scores' : (lang === 'sc' ? '凯爷抄谱 Mr. K Scores' : '凱爺抄譜 Mr. K Scores'),
      avatarUrl: `${new URL(request.url).origin}/assets/kaiye-avatar.gif` }) }).catch(() => false);
  return json({ ok: true });
}
