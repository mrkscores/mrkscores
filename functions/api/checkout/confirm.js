// Mr. K Scores — POST /api/checkout/confirm：付款回站備援入帳
// body: { session_id }（登入用戶自己的 Checkout Session）
// 向 Stripe 回查真 session：paid + metadata email = 登入用戶 +
// 白名單金額才入帳；與 webhook 共用 session id 冪等鍵，只入一次。
// webhook 正常到達時這裡回 duplicate:true，餘額照樣正確。
// env: DB（D1 綁定）、STRIPE_SECRET_KEY
import { json, ensureSchema, authUser } from '../../_lib/platform.js';
import { confirmCheckoutSession } from '../../_lib/stripe.js';

export async function onRequestPost({ request, env }) {
  if (!env.DB) return json({ ok: false, error: 'not_configured' }, 503);
  try {
    await ensureSchema(env.DB);
    const user = await authUser(env.DB, request);
    const email = typeof user === 'string' ? user : user?.email;
    if (!email) return json({ ok: false, error: 'unauthorized' }, 401);

    let body;
    try { body = await request.json(); } catch { return json({ ok: false, error: 'bad_json' }, 400); }
    const sessionId = body?.session_id ?? body?.sessionId;
    const { status, body: out } = await confirmCheckoutSession({
      db: env.DB, env, sessionId, email,
    });
    return json(out, status);
  } catch (e) {
    console.error('checkout confirm failed', e?.message ?? e);
    return json({ ok: false, error: 'internal' }, 500);
  }
}
