// Mr. K Scores — POST /api/checkout：登入用戶買 K 點，建 Stripe Checkout Session
// body: { points: 10|30|50|100 }（四檔白名單，金額見 _lib/stripe.js PACKS）
// 回:   { ok:true, url, id }，前端導向 url 付款（先存 id 供回站 confirm）。
//       建 session 前程式自動確保 webhook endpoint 存在（免人工鑰匙）；
//       入帳由 /api/stripe-webhook 回查事件、或回站 /api/checkout/confirm
//       回查 session，兩邊共用 session id 冪等鍵只入一次。
// env:  DB（D1 綁定）、STRIPE_SECRET_KEY（未設回 503，前端退回模擬/提示）

import { json, ensureSchema, authUser } from '../_lib/platform.js';
import { packForPoints, createCheckoutSession } from '../_lib/stripe.js';

export async function onRequestPost({ request, env }) {
  if (!env.DB) return json({ ok: false, error: 'not_configured' }, 503);
  try {
    await ensureSchema(env.DB);
    const user = await authUser(env.DB, request);
    const email = typeof user === 'string' ? user : user?.email;
    if (!email) return json({ ok: false, error: 'unauthorized' }, 401);

    let body;
    try { body = await request.json(); } catch { return json({ ok: false, error: 'bad_json' }, 400); }
    if (!packForPoints(body?.points)) {
      return json({ ok: false, error: 'invalid_pack' }, 400);
    }
    if (!env.STRIPE_SECRET_KEY) {
      return json({ ok: false, error: 'stripe_not_configured' }, 503);
    }

    const origin = new URL(request.url).origin;
    const session = await createCheckoutSession({
      env, origin, email, points: body.points,
    });
    return json(session);
  } catch (e) {
    if (e?.code === 'invalid_pack') return json({ ok: false, error: 'invalid_pack' }, 400);
    if (e?.code === 'stripe_not_configured') {
      return json({ ok: false, error: 'stripe_not_configured' }, 503);
    }
    if (e?.code === 'stripe_error') {
      // 誠實回 502；只帶 Stripe 的錯誤 code，絕不透傳 key 或原始 message
      console.error('stripe checkout failed', e.stripeStatus ?? '', e.stripeCode ?? '');
      return json({ ok: false, error: 'stripe_error', code: e.stripeCode ?? null }, 502);
    }
    console.error('checkout failed', e?.message ?? e);
    return json({ ok: false, error: 'internal' }, 500);
  }
}
