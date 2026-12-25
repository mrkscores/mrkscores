// Mr. K Scores — POST /api/stripe-webhook：Stripe 付款完成通知，自動入 K 點
// 零人工鑰匙：webhook endpoint 由建 checkout 時程式自動建立，
// 不需要 STRIPE_WEBHOOK_SECRET。通知 body 只當不可信提示，
// 拿 event id 向 Stripe API 回查真事件才入帳（見 _lib/stripe.js）。
// env: DB（D1 綁定）、STRIPE_SECRET_KEY（回查用；未設且無舊 whsec 回 503）
// STRIPE_WEBHOOK_SECRET 為可選舊相容：有設且簽名通過可走簽名路徑。
import { json, ensureSchema } from '../_lib/platform.js';
import { processStripeWebhook } from '../_lib/stripe.js';

export async function onRequestPost({ request, env }) {
  if (!env.DB) return json({ error: 'not_configured' }, 503);
  if (!env.STRIPE_SECRET_KEY && !env.STRIPE_WEBHOOK_SECRET) {
    return json({ error: 'stripe_not_configured' }, 503);
  }
  try {
    const rawBody = await request.text();
    await ensureSchema(env.DB);
    const { status, body } = await processStripeWebhook({
      db: env.DB,
      rawBody,
      signatureHeader: request.headers.get('stripe-signature'),
      secret: env.STRIPE_WEBHOOK_SECRET,
      stripeSecretKey: env.STRIPE_SECRET_KEY,
    });
    return json(body, status);
  } catch (e) {
    // DB 等內部錯誤回 500：Stripe 會自動重送，冪等設計保證不重複入帳
    console.error('stripe webhook failed', e?.message ?? e);
    return json({ error: 'internal' }, 500);
  }
}
