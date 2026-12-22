// 成交信寄送（報價/確認/交付）：經 Resend，寄件人 hello@mrkscores.com，
// reply-to hello@mrkscores.com。口令閘門沿用 SPARK_PROXY_TOKEN。
export async function onRequestPost({ request, env }) {
  if (!env.RESEND_API_KEY || !env.SPARK_PROXY_TOKEN) {
    return Response.json({ ok: false, error: 'not configured' }, { status: 503 });
  }
  if (request.headers.get('x-proxy-token') !== env.SPARK_PROXY_TOKEN) {
    return Response.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  }
  let body;
  try { body = await request.json(); } catch {
    return Response.json({ ok: false, error: 'bad json' }, { status: 400 });
  }
  const { to, subject, html, text, attachments } = body || {};
  if (!to || !subject || (!html && !text)) {
    return Response.json({ ok: false, error: 'missing to/subject/body' }, { status: 400 });
  }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: env.RESEND_FROM || '凱爺抄譜 Mr. K Scores <hello@mrkscores.com>',
      to: Array.isArray(to) ? to : [to],
      reply_to: 'hello@mrkscores.com',
      subject, html, text,
      attachments: Array.isArray(attachments) ? attachments : undefined,
    }),
  });
  const data = await res.json().catch(() => ({}));
  return Response.json({ ok: res.ok, id: data.id || null, error: res.ok ? null : (data.message || res.status) },
    { status: res.ok ? 200 : 502 });
}
export async function onRequestGet() {
  return Response.json({ ok: true, service: 'mrk-send' });
}
