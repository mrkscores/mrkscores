// Mr. K Scores 帳號系統（Cloudflare Pages Function + D1）
// email 驗證碼登入（Resend 寄）、綁手機號查重、點數（新帳號送 10 點、
// 邀請代碼制：每帳號一組 6 碼邀請碼，新帳號註冊後 48 小時內兌換他人代碼
// 雙方各 +10 點、每帳號只能兌換一次、邀請人最多成功 10 次＝100 點、
// 1 點 = 1 頁）、全站每月免費總量上限。
// 每次點數異動都寫 point_ledger 流水（見 _lib/platform.js 冪等原則）：
//   signup ref=email／invite_redeem ref=inviter:redeemer／
//   invite_reward ref=redeemer／spend ref=legacy:<隨機>（舊版直接扣點，
//   訂單扣點由訂單 API 以 kind=order、ref=order_id 處理）。
//
// 儲存選 D1 不選 KV：email/手機號需要唯一性保證、點數扣減需要條件更新，
// KV 是最終一致性、無唯一約束，防刷與扣點都會出競態。D1 免費額度
// （5GB、每日 500 萬列讀 / 10 萬列寫）對引流期綽綽有餘。
//
// 上線前設定（dashboard 手動）：
//   1. Workers & Pages → D1 → 建資料庫 mrkscores
//   2. Pages 專案 mrkscores → Settings → Bindings → D1 綁定，變數名 DB
//   3. 選填變數 FREE_MONTHLY_CAP（每月免費總頁數，預設 500）
// 未綁 DB 時回 503，前端誠實顯示維護中（無模擬 fallback）。
// 寄件人：RESEND_FROM 已設定就只用它寄、失敗誠實回 502（未驗證網域寄不
// 出去時不改用 onboarding@resend.dev 假裝能寄任意用戶——onboarding 只能
// 寄給 Resend 帳號本人）；RESEND_FROM 未設定才用 onboarding（開發期）。

import {
  json, sha256, ensureSchema, authUser, publicUser, PACKS, ledgerInsertStmt,
  SIGNUP_POINTS, INVITE_POINTS, INVITE_MAX,
} from '../_lib/platform.js';
import { cardEmail } from '../_lib/email-card.js';
import {
  b64url, b64urlDecode, cborDecode, parseAuthData, verifyAssertion, checkClientAndAuth,
} from '../_lib/webauthn.js';

const REDEEM_WINDOW_MS = 48 * 3600 * 1000; // 新帳號註冊後兌換期限
const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 無 0/O/1/I 易混字元
const INVITE_CODE_RE = /^[A-HJ-NP-Z2-9]{6}$/;
const CODE_TTL_MS = 10 * 60 * 1000;
const SESSION_TTL_MS = 30 * 24 * 3600 * 1000;

const rand = n => [...crypto.getRandomValues(new Uint8Array(n))].map(b => b.toString(16).padStart(2, '0')).join('');
// 帳號身分正規化：擋 Gmail 別名量產假帳號（a.b+1@gmail / ab+2@gmail 都是同一人）。
// +標籤一律去掉；Gmail 再去點、googlemail 併入 gmail。驗證碼寄到正規化地址，同一信箱照收。
const normEmail = e => {
  const s = String(e ?? '').trim().toLowerCase();
  const at = s.lastIndexOf('@');
  if (at < 1) return s;
  let local = s.slice(0, at).split('+')[0];
  let domain = s.slice(at + 1);
  if (domain === 'gmail.com' || domain === 'googlemail.com') {
    local = local.replace(/\./g, '');
    domain = 'gmail.com';
  }
  return local + '@' + domain;
};
const normName = n => { const s = String(n ?? '').trim(); return s && [...s].length <= 30 ? s : null; };
const normPhone = p => String(p ?? '').replace(/[^\d+]/g, '').replace(/^\+?1(\d{10})$/, '+1$1');
const monthKey = () => new Date().toISOString().slice(0, 7);

// ---- 免費防刷組合：一次性信箱黑名單 + IP 限流 + Turnstile 人機驗證 ----
const DISPOSABLE_DOMAINS = new Set([
  'mailinator.com','guerrillamail.com','guerrillamailblock.com','sharklasers.com',
  'grr.la','spam4.me','10minutemail.com','10minutemail.net','tempmail.com',
  'temp-mail.org','temp-mail.io','tempmailo.com','tmpmail.org','tmpmail.net',
  'yopmail.com','throwawaymail.com','getnada.com','maildrop.cc','trashmail.com',
  'fakeinbox.com','mohmal.com','emailondeck.com','tempail.com','disposablemail.com',
  'mintemail.com','mytemp.email','mailnesia.com','inboxkitten.com','burner.kiwi',
  'pokemail.net','guerrillamail.info','guerrillamail.net','guerrillamail.org',
  'spamgourmet.com','mailcatch.com','tempinbox.com','anonbox.net','deadaddress.com',
]);
const isDisposable = email => DISPOSABLE_DOMAINS.has(email.slice(email.lastIndexOf('@') + 1));

// 每小時滑動窗限流：未超限才記一筆並放行。IP 缺席（本機測試）不擋。
async function rateLimit(db, bucket, limit) {
  const now = Date.now();
  const row = await db.prepare(
    'SELECT COUNT(*) AS c FROM rate_hits WHERE bucket=? AND created>?')
    .bind(bucket, now - 3600e3).first();
  if (row && row.c >= limit) return false;
  await db.prepare('INSERT INTO rate_hits(bucket,created) VALUES(?,?)').bind(bucket, now).run();
  if (Math.random() < 0.02)
    await db.prepare('DELETE FROM rate_hits WHERE created<?').bind(now - 86400e3).run().catch(() => {});
  return true;
}

// Turnstile：未設定 TURNSTILE_SECRET 時不擋（金鑰裝好才啟用，避免先上程式就鎖死註冊）。
async function turnstileOk(env, token, ip) {
  if (!env.TURNSTILE_SECRET) return true;
  if (!token) return false;
  try {
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: String(token),
        ...(ip ? { remoteip: ip } : {}) }),
    });
    const j = await r.json().catch(() => null);
    return !!(j && j.success);
  } catch { return false; }
}

// 安全隨機 6 碼驗證碼（100000–999999，rejection sampling 避免 modulo bias；
// 不用 Math.random，也不產生前導零以免前端數字輸入吃掉）。
function genVerifyCode() {
  const RANGE = 900000, LIMIT = Math.floor(2 ** 32 / RANGE) * RANGE;
  const buf = new Uint32Array(1);
  do { crypto.getRandomValues(buf); } while (buf[0] >= LIMIT);
  return String(100000 + (buf[0] % RANGE));
}

const CODE_T = {
  tc: { subject: c => `凱爺抄譜驗證碼：${c}`, heading: '你的驗證碼',
    body: '請回到剛才的頁面，輸入這組驗證碼。10 分鐘內有效。',
    note: '如果不是你本人操作，忽略這封信就好，帳號不會有任何變動。', sign: '凱爺抄譜 Mr. K Scores' },
  sc: { subject: c => `凯爷抄谱验证码：${c}`, heading: '你的验证码',
    body: '请回到刚才的页面，输入这组验证码。10 分钟内有效。',
    note: '如果不是你本人操作，忽略这封信就好，账号不会有任何变动。', sign: '凯爷抄谱 Mr. K Scores' },
  en: { subject: c => `Mr. K Scores verification code: ${c}`, heading: 'Your verification code',
    body: 'Head back to the page you were on and enter this code. It’s good for 10 minutes.',
    note: 'Wasn’t you? Just ignore this email — nothing on your account will change.', sign: 'Mr. K Scores' },
};
async function sendCode(env, email, code, lang, origin) {
  const from = env.RESEND_FROM || '凱爺抄譜 Mr. K Scores <onboarding@resend.dev>';
  const t = CODE_T[lang] || CODE_T.tc;
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from, to: [email],
        subject: t.subject(code),
        text: `${code}\n\n${t.body}\n\n— ${t.sign}`,
        html: cardEmail({ heading: t.heading, paragraphs: [t.body], bigCode: code, note: t.note, sign: t.sign, avatarUrl: `${origin}/assets/kaiye-avatar.gif` }),
      }),
    });
    return res.ok; // 失敗不重寄、不洩漏 Resend 回應內容，呼叫端誠實回 502
  } catch { return false; }
}

async function genInviteCode(db) {
  for (let i = 0; i < 50; i++) {
    const bytes = crypto.getRandomValues(new Uint8Array(6));
    const code = [...bytes].map(b => INVITE_ALPHABET[b % INVITE_ALPHABET.length]).join('');
    const taken = await db.prepare('SELECT email FROM users WHERE invite_code=?').bind(code).first();
    if (!taken) return code;
  }
  throw new Error('invite_code_gen_failed');
}

// ---- 通行密鑰（Passkey）----
const rpIdOf = request => {
  const host = new URL(request.url).hostname;
  return host === 'www.mrkscores.com' ? 'mrkscores.com' : host;
};
async function newChallenge(db, email, kind) {
  const challenge = b64url(crypto.getRandomValues(new Uint8Array(32)));
  await db.prepare('INSERT INTO auth_challenges(challenge,email,kind,expires) VALUES(?,?,?,?)')
    .bind(challenge, email || '', kind, Date.now() + 5 * 60 * 1000).run();
  return challenge;
}
async function takeChallenge(db, challenge, kind) {
  const row = await db.prepare(
    'SELECT * FROM auth_challenges WHERE challenge=? AND kind=?').bind(challenge, kind).first();
  if (!row) return null;
  await db.prepare('DELETE FROM auth_challenges WHERE challenge=?').bind(challenge).run();
  return row.expires >= Date.now() ? row : null;
}
async function userWithPasskeys(db, user) {
  const row = await db.prepare('SELECT COUNT(*) AS c FROM passkeys WHERE email=?')
    .bind(user.email).first();
  return { ...publicUser(user), hasPasskey: !!(row && row.c > 0) };
}
async function issueSession(db, email) {
  const token = rand(32);
  await db.prepare('INSERT INTO sessions(token_hash,email,expires) VALUES(?,?,?)')
    .bind(await sha256(token), email, Date.now() + SESSION_TTL_MS).run();
  return token;
}

export async function onRequestPost(ctx) {
  try { return await handlePost(ctx); }
  catch { return json({ error: 'internal', message: '系統忙碌，稍後再試' }, 500); }
}

async function handlePost({ request, env }) {
  if (!env.DB) return json({ error: 'not_configured', message: '帳號系統維護中，稍後再試' }, 503);
  const db = env.DB;
  await ensureSchema(db);
  let body;
  try { body = await request.json(); } catch { return json({ error: 'bad_json' }, 400); }
  const action = body.action;
  const ip = request.headers.get('cf-connecting-ip') || '';

  if (action === 'request-code') {
    const email = normEmail(body.email);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: 'bad_email', message: 'email 格式不對' }, 400);
    // 人機驗證最先過（登入/註冊都要，Ting-Yi 定案）；沒過連帳號存不存在都不透露。
    if (!await turnstileOk(env, body.turnstile, ip))
      return json({ error: 'captcha_failed', message: '人機驗證沒過，再試一次。' }, 403);
    // 登入/註冊分流：login 只認已註冊 email（不寄碼、前端切註冊頁）；
    // register 只認未註冊 email 且必填稱呼；沒帶 mode 維持舊行為（必填稱呼、兩者皆可）。
    const mode = body.mode === 'login' || body.mode === 'register' ? body.mode : null;
    const existing = await db.prepare('SELECT email FROM users WHERE email=?').bind(email).first();
    if (mode === 'login' && !existing)
      return json({ error: 'not_registered', message: '這個 email 還沒有帳號，先註冊吧。' }, 404);
    if (mode === 'register' && existing)
      return json({ error: 'already_registered', message: '這個 email 已有帳號，直接登入就好。' }, 409);
    if (mode !== 'login' && !normName(body.name))
      return json({ error: 'name_required', message: '先填帳戶名稱，凱爺才知道怎麼稱呼你。' }, 400);
    if (!existing && isDisposable(email))
      return json({ error: 'disposable_email', message: '這個信箱看起來是一次性的，換個常用信箱吧。' }, 400);
    if (ip && !await rateLimit(db, 'code:' + ip, Number(env.RATE_CODE_PER_HOUR || 20)))
      return json({ error: 'rate_limited', message: '操作太頻繁了，休息一下再試。' }, 429);
    const now = Date.now(), today = new Date().toISOString().slice(0, 10);
    const prev = await db.prepare('SELECT * FROM codes WHERE email=?').bind(email).first();
    if (prev && now - prev.sent_at < 60 * 1000) return json({ error: 'too_fast', message: '一分鐘後再寄一次' }, 429);
    if (prev && prev.sent_day === today && prev.sent_count >= 5)
      return json({ error: 'daily_cap', message: '今天寄太多次了，明天再來' }, 429);
    const code = genVerifyCode();
    await db.prepare(`INSERT INTO codes(email,hash,expires,attempts,sent_at,sent_day,sent_count)
      VALUES(?,?,?,?,?,?,?) ON CONFLICT(email) DO UPDATE SET hash=excluded.hash,expires=excluded.expires,
      attempts=0,sent_at=excluded.sent_at,sent_day=excluded.sent_day,
      sent_count=CASE WHEN codes.sent_day=excluded.sent_day THEN codes.sent_count+1 ELSE 1 END`)
      .bind(email, await sha256(email + ':' + code), now + CODE_TTL_MS, 0, now, today, 1).run();
    if (!env.RESEND_API_KEY || !(await sendCode(env, email, code, body.lang, new URL(request.url).origin)))
      return json({ error: 'send_failed', message: '驗證碼寄不出去，稍後再試' }, 502);
    return json({ ok: true, isNew: !existing });
  }

  if (action === 'verify') {
    const email = normEmail(body.email), code = String(body.code ?? '').trim();
    const row = await db.prepare('SELECT * FROM codes WHERE email=?').bind(email).first();
    if (!row || row.expires < Date.now()) return json({ error: 'expired', message: '驗證碼過期了，重新寄一次' }, 400);
    if (row.attempts >= 5) return json({ error: 'locked', message: '試太多次了，重新寄一次' }, 429);
    if (row.hash !== await sha256(email + ':' + code)) {
      await db.prepare('UPDATE codes SET attempts=attempts+1 WHERE email=?').bind(email).run();
      return json({ error: 'wrong_code', message: '驗證碼不對' }, 400);
    }
    let user = await db.prepare('SELECT * FROM users WHERE email=?').bind(email).first();
    if (!user && isDisposable(email))
      return json({ error: 'disposable_email', message: '這個信箱看起來是一次性的，換個常用信箱吧。' }, 400);
    const name = normName(body.name);
    if (!user && !name) // 新帳號才必填稱呼；不消耗驗證碼，填好再按一次即可
      return json({ error: 'name_required', message: '先填帳戶名稱，凱爺才知道怎麼稱呼你。' }, 400);
    await db.prepare('DELETE FROM codes WHERE email=?').bind(email).run();
    let isNew = false;
    if (!user) {
      // 邀請碼註冊即生成、永久不變；?ref= 連結只在前端預填兌換欄，
      // 兌換一律走 redeem 動作（48 小時窗內由新帳號本人確認）。
      // 建帳號與送點流水同一 batch；INSERT OR IGNORE + 流水 (kind,ref)
      // 唯一鍵讓並發重複 verify 只入帳一次（輸家拿到既有帳號照常登入）。
      const inviteCode = await genInviteCode(db);
      const now = Date.now();
      const results = await db.batch([
        db.prepare('INSERT OR IGNORE INTO users(email,name,points,invite_code,created) VALUES(?,?,?,?,?)')
          .bind(email, name, SIGNUP_POINTS, inviteCode, now),
        ledgerInsertStmt(db, { email, delta: SIGNUP_POINTS, balanceAfter: SIGNUP_POINTS, kind: 'signup', ref: email, created: now }),
      ]);
      isNew = !!results[0].meta.changes;
      user = await db.prepare('SELECT * FROM users WHERE email=?').bind(email).first();
    } else if (name && name !== user.name) { // 有填名稱才覆蓋；登入不填就保留原稱呼
      await db.prepare('UPDATE users SET name=? WHERE email=?').bind(name, email).run();
      user = await db.prepare('SELECT * FROM users WHERE email=?').bind(email).first();
    }
    const token = rand(32);
    await db.prepare('INSERT INTO sessions(token_hash,email,expires) VALUES(?,?,?)')
      .bind(await sha256(token), email, Date.now() + SESSION_TTL_MS).run();
    return json({ ok: true, token, isNew, user: await userWithPasskeys(db, user) });
  }

  if (action === 'passkey-login-options') {
    if (ip && !await rateLimit(db, 'pklogin:' + ip, Number(env.RATE_PKLOGIN_PER_HOUR || 30)))
      return json({ error: 'rate_limited', message: '操作太頻繁了，休息一下再試。' }, 429);
    const challenge = await newChallenge(db, '', 'login');
    return json({ ok: true, challenge, rpId: rpIdOf(request), timeout: 120000,
      userVerification: 'preferred' });
  }

  if (action === 'passkey-login-verify') {
    try {
      const credId = String(body.credentialId ?? '');
      const row = await db.prepare('SELECT * FROM passkeys WHERE credential_id=?')
        .bind(credId).first();
      if (!row) return json({ error: 'passkey_not_found', message: '這把通行密鑰還沒綁帳號，先用驗證碼登入再綁定。' }, 404);
      const clientData = b64urlDecode(body.clientDataJSON);
      const cd = JSON.parse(new TextDecoder().decode(clientData));
      const ch = await takeChallenge(db, cd.challenge, 'login');
      if (!ch) return json({ error: 'challenge_expired', message: '通行密鑰驗證過期了，再試一次。' }, 400);
      const authData = b64urlDecode(body.authenticatorData);
      const auth = await checkClientAndAuth({
        clientDataJSONBytes: clientData, authDataBytes: authData,
        type: 'webauthn.get', challenge: cd.challenge, rpId: rpIdOf(request),
      });
      const ok = await verifyAssertion(JSON.parse(row.public_key), authData, clientData,
        b64urlDecode(body.signature));
      if (!ok) return json({ error: 'passkey_invalid', message: '通行密鑰驗證沒過，再試一次。' }, 403);
      if (auth.signCount > 0 && row.sign_count > 0 && auth.signCount <= row.sign_count)
        return json({ error: 'passkey_invalid', message: '通行密鑰驗證沒過，再試一次。' }, 403);
      await db.prepare('UPDATE passkeys SET sign_count=? WHERE credential_id=?')
        .bind(auth.signCount, credId).run();
      const acct = await db.prepare('SELECT * FROM users WHERE email=?').bind(row.email).first();
      if (!acct) return json({ error: 'passkey_not_found', message: '帳號不存在。' }, 404);
      const token = await issueSession(db, row.email);
      return json({ ok: true, token, isNew: false, user: await userWithPasskeys(db, acct) });
    } catch {
      return json({ error: 'passkey_invalid', message: '通行密鑰驗證沒過，再試一次。' }, 403);
    }
  }

  const user = await authUser(db, request);
  if (!user) return json({ error: 'unauthorized', message: '先登入' }, 401);

  if (action === 'me') return json({ ok: true, user: await userWithPasskeys(db, user) });

  if (action === 'passkey-register-options') {
    const challenge = await newChallenge(db, user.email, 'register');
    const { results } = await db.prepare(
      'SELECT credential_id FROM passkeys WHERE email=?').bind(user.email).all();
    return json({
      ok: true, challenge, rpId: rpIdOf(request), rpName: '凱爺抄譜 Mr. K Scores',
      userId: b64url(new TextEncoder().encode(user.email)),
      userName: user.email, userDisplayName: user.name || user.email,
      excludeCredentials: results.map(r => r.credential_id),
      timeout: 120000,
    });
  }

  if (action === 'passkey-register-verify') {
    try {
      const clientData = b64urlDecode(body.clientDataJSON);
      const cd = JSON.parse(new TextDecoder().decode(clientData));
      const ch = await takeChallenge(db, cd.challenge, 'register');
      if (!ch || ch.email !== user.email)
        return json({ error: 'challenge_expired', message: '綁定過期了，再試一次。' }, 400);
      const [att] = cborDecode(b64urlDecode(body.attestationObject));
      if (att.get('fmt') !== 'none')
        return json({ error: 'passkey_invalid', message: '這種通行密鑰暫時不支援。' }, 400);
      const authData = att.get('authData');
      const auth = await checkClientAndAuth({
        clientDataJSONBytes: clientData, authDataBytes: authData,
        type: 'webauthn.create', challenge: cd.challenge, rpId: rpIdOf(request),
      });
      if (!auth.credentialId || !auth.publicKeyJwk)
        return json({ error: 'passkey_invalid', message: '綁定沒成功，再試一次。' }, 400);
      const credId = b64url(auth.credentialId);
      const existing = await db.prepare('SELECT email FROM passkeys WHERE credential_id=?')
        .bind(credId).first();
      if (existing && existing.email !== user.email)
        return json({ error: 'passkey_taken', message: '這把通行密鑰已綁別的帳號。' }, 409);
      await db.prepare(
        `INSERT INTO passkeys(credential_id,email,public_key,sign_count,created)
         VALUES(?,?,?,?,?)
         ON CONFLICT(credential_id) DO UPDATE SET public_key=excluded.public_key,
           sign_count=excluded.sign_count`)
        .bind(credId, user.email, JSON.stringify(auth.publicKeyJwk), auth.signCount, Date.now()).run();
      return json({ ok: true, user: await userWithPasskeys(db, user) });
    } catch {
      return json({ error: 'passkey_invalid', message: '綁定沒成功，再試一次。' }, 400);
    }
  }

  if (action === 'ledger') { // 自己最近流水（對帳頁／E2E），最多 50 筆
    const limit = Math.min(50, Math.max(1, Math.floor(Number(body.limit)) || 50));
    const { results } = await db.prepare(
      `SELECT id,delta,balance_after,kind,ref,created FROM point_ledger
       WHERE email=? ORDER BY created DESC, id DESC LIMIT ?`
    ).bind(user.email, limit).all();
    return json({
      ok: true, points: user.points,
      ledger: results.map(r => ({
        id: r.id, delta: r.delta, balanceAfter: r.balance_after,
        kind: r.kind, ref: r.ref, createdAt: r.created,
      })),
    });
  }

  if (action === 'logout') { // 登出即刪 session，舊 token 立刻失效
    const token = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    await db.prepare('DELETE FROM sessions WHERE token_hash=?').bind(await sha256(token)).run();
    return json({ ok: true });
  }

  if (action === 'update-name') {
    const name = normName(body.name);
    if (!name) return json({ error: 'name_required', message: '填個名稱吧，1–30 字。' }, 400);
    await db.prepare('UPDATE users SET name=? WHERE email=?').bind(name, user.email).run();
    const fresh = await db.prepare('SELECT * FROM users WHERE email=?').bind(user.email).first();
    return json({ ok: true, user: publicUser(fresh) });
  }

  if (action === 'bind-phone') {
    const phone = normPhone(body.phone);
    if (!/^\+?\d{8,15}$/.test(phone)) return json({ error: 'bad_phone', message: '手機號格式不對' }, 400);
    const taken = await db.prepare('SELECT email FROM users WHERE phone=?').bind(phone).first();
    if (taken && taken.email !== user.email)
      return json({ error: 'phone_taken', message: '這支手機已經綁過帳號了' }, 409);
    await db.prepare('UPDATE users SET phone=? WHERE email=?').bind(phone, user.email).run();
    const fresh = await db.prepare('SELECT * FROM users WHERE email=?').bind(user.email).first();
    return json({ ok: true, user: publicUser(fresh) });
  }

  if (action === 'redeem') {
    // 兌換不做人機驗證（2026-12-24 Ting-Yi 定案移除白框）；防刷靠登入/註冊驗證＋IP 限流＋一次性信箱封鎖。
    if (ip && !await rateLimit(db, 'redeem:' + ip, Number(env.RATE_REDEEM_PER_HOUR || 10)))
      return json({ error: 'rate_limited', message: '操作太頻繁了，休息一下再試。' }, 429);
    const code = String(body.code ?? '').trim().toUpperCase();
    if (!INVITE_CODE_RE.test(code))
      return json({ error: 'bad_format', message: '代碼是 6 碼英文字母＋數字，再檢查一下' }, 400);
    if (code === user.invite_code)
      return json({ error: 'own_code', message: '這是你自己的代碼，要填朋友的喔' }, 400);
    if (user.redeemed_invite)
      return json({ error: 'already_redeemed', message: '你已經兌換過邀請碼了，一個帳號只能兌換一次' }, 409);
    const cutoff = Date.now() - REDEEM_WINDOW_MS;
    if (!user.created || user.created <= cutoff)
      return json({ error: 'expired_window', message: '超過註冊後 48 小時了，沒辦法再兌換' }, 403);
    const inviter = await db.prepare('SELECT * FROM users WHERE invite_code=?').bind(code).first();
    if (!inviter)
      return json({ error: 'code_not_found', message: '找不到這組代碼，再核對一次' }, 404);
    if (inviter.email === user.email)
      return json({ error: 'own_code', message: '這是你自己的代碼，要填朋友的喔' }, 400);
    if ((inviter.invite_count || 0) >= INVITE_MAX)
      return json({ error: 'inviter_full', message: '這組代碼的邀請次數已經用完了（10 次）' }, 409);
    // 雙方入帳＋兩筆流水同一 batch，條件互相把關防競態：
    // - 兌換者更新要求未兌換、48h 內、邀請人未滿額；
    // - 邀請人更新要求兌換者已標記兌換、且尚無 invite_reward 流水
    //   （擋並發重複兌換時邀請人被重複入帳）；
    // - 流水以 guard 綁兌換標記：更新沒成立就不留流水；ref 唯一鍵
    //   再擋重送（invite_redeem ref 含雙方 email，同一邀請人的多位
    //   兌換者才不會互相撞唯一鍵而漏記流水）。
    // balanceAfter 傳 null＝在 batch 內讀 UPDATE 後的 points，餘額精確。
    const now = Date.now();
    const redeemedGuard = 'EXISTS(SELECT 1 FROM users WHERE email=? AND redeemed_invite=1 AND redeemed_code=?)';
    const results = await db.batch([
      db.prepare(`UPDATE users SET points=points+?, redeemed_invite=1, redeemed_code=?
        WHERE email=? AND redeemed_invite=0 AND created>?
          AND EXISTS(SELECT 1 FROM users WHERE invite_code=? AND invite_count<? AND email<>?)`)
        .bind(INVITE_POINTS, code, user.email, cutoff, code, INVITE_MAX, user.email),
      db.prepare(`UPDATE users SET points=points+?, invite_count=invite_count+1,
          invite_earned=invite_earned+?
        WHERE email=? AND invite_count<?
          AND EXISTS(SELECT 1 FROM users WHERE email=? AND redeemed_invite=1 AND redeemed_code=?)
          AND NOT EXISTS(SELECT 1 FROM point_ledger WHERE kind='invite_reward' AND ref=?)`)
        .bind(INVITE_POINTS, INVITE_POINTS, inviter.email, INVITE_MAX, user.email, code, user.email),
      ledgerInsertStmt(db, {
        email: user.email, delta: INVITE_POINTS, kind: 'invite_redeem',
        ref: `${inviter.email}:${user.email}`, created: now,
        guard: redeemedGuard, guardBinds: [user.email, code],
      }),
      ledgerInsertStmt(db, {
        email: inviter.email, delta: INVITE_POINTS, kind: 'invite_reward',
        ref: user.email, created: now,
        guard: redeemedGuard, guardBinds: [user.email, code],
      }),
    ]);
    if (!results[0].meta.changes || !results[1].meta.changes)
      return json({ error: 'inviter_full', message: '這組代碼的邀請次數已經用完了（10 次）' }, 409);
    const fresh = await db.prepare('SELECT * FROM users WHERE email=?').bind(user.email).first();
    return json({ ok: true, gained: INVITE_POINTS, user: publicUser(fresh) });
  }

  if (action === 'spend') {
    // 舊版直接扣點（legacy）：訂單扣點由訂單 API 處理，此處保留相容。
    const pages = Math.floor(Number(body.pages));
    if (!pages || pages < 1) return json({ error: 'bad_pages' }, 400);
    if (!user.phone) return json({ error: 'need_phone', message: '先綁手機號才能用免費點數' }, 403);
    const use = Math.min(pages, user.points);
    if (use < 1) return json({ error: 'no_points', message: '點數用完了' }, 402);
    const cap = Number(env.FREE_MONTHLY_CAP || 500), month = monthKey();
    await db.prepare('INSERT OR IGNORE INTO monthly_usage(month,pages_used) VALUES(?,0)').bind(month).run();
    const usage = await db.prepare('SELECT pages_used FROM monthly_usage WHERE month=?').bind(month).first();
    const allowed = Math.min(use, Math.max(0, cap - usage.pages_used));
    if (allowed < 1) return json({ error: 'monthly_cap', message: '本月免費額度用完了，下個月再來' }, 429);
    // 條件扣點＋流水同一 batch；扣點條件競態下不成立時，刪掉剛寫的流水
    // （ref 隨機唯一，刪的就是這一筆）再回 no_points，帳目不留假流水。
    const ref = `legacy:${rand(16)}`;
    const results = await db.batch([
      db.prepare('UPDATE users SET points=points-? WHERE email=? AND points>=?')
        .bind(allowed, user.email, allowed),
      ledgerInsertStmt(db, {
        email: user.email, delta: -allowed, balanceAfter: user.points - allowed,
        kind: 'spend', ref,
      }),
    ]);
    if (!results[0].meta.changes) {
      await db.prepare("DELETE FROM point_ledger WHERE kind='spend' AND ref=?").bind(ref).run();
      return json({ error: 'no_points', message: '點數用完了' }, 402);
    }
    await db.prepare('UPDATE monthly_usage SET pages_used=pages_used+? WHERE month=?').bind(allowed, month).run();
    const fresh = await db.prepare('SELECT * FROM users WHERE email=?').bind(user.email).first();
    return json({ ok: true, usedPoints: allowed, user: publicUser(fresh) });
  }

  return json({ error: 'unknown_action' }, 400);
}

export async function onRequestGet({ env }) {
  return json({ ok: true, configured: !!env.DB, signupPoints: SIGNUP_POINTS,
    invitePoints: INVITE_POINTS, inviteMax: INVITE_MAX, packs: PACKS,
    redeemWindowHours: REDEEM_WINDOW_MS / 3600000,
    monthlyCap: Number(env.FREE_MONTHLY_CAP || 500) });
}
