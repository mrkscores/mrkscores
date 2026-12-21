// Mr. K Scores Spark 跳板（Cloudflare Pages Function）
// 轉發 chat/completions 到 Meta Model API（api.meta.ai），模型固定 muse-spark-1.3。
// 環境變數（CF Pages Settings > Variables and secrets，Production，Type=Secret）：
//   META_API_KEY       必填，dev.meta.ai 建的 key
//   SPARK_PROXY_TOKEN  必填，自訂存取口令；呼叫端須帶 header  x-proxy-token: <口令>
// 沒有口令或口令不對一律 401，避免公開端點被盜刷額度。

const MODEL = 'muse-spark-1.3';
const UPSTREAM = 'https://api.meta.ai/v1/chat/completions';
const MAX_BODY = 30 * 1024 * 1024; // 頁圖 base64 上限

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function onRequestPost({ request, env }) {
  if (!env.META_API_KEY || !env.SPARK_PROXY_TOKEN) {
    return json({ error: 'proxy not configured' }, 503);
  }
  const token = request.headers.get('x-proxy-token') || '';
  if (!timingSafeEqual(token, env.SPARK_PROXY_TOKEN)) {
    return json({ error: 'unauthorized' }, 401);
  }
  const len = Number(request.headers.get('content-length') || 0);
  if (len > MAX_BODY) return json({ error: 'body too large' }, 413);

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'invalid json' }, 400);
  }
  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    return json({ error: 'messages required' }, 400);
  }

  const payload = {
    model: MODEL,
    messages: body.messages,
    stream: false,
  };
  if (typeof body.temperature === 'number') payload.temperature = body.temperature;
  if (typeof body.max_tokens === 'number') {
    payload.max_tokens = Math.min(body.max_tokens, 32768);
  }
  if (body.response_format) payload.response_format = body.response_format;

  const res = await fetch(UPSTREAM, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.META_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  return new Response(text, {
    status: res.status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

export async function onRequestGet({ env }) {
  return json({
    ok: true,
    model: MODEL,
    configured: Boolean(env.META_API_KEY && env.SPARK_PROXY_TOKEN),
  });
}
