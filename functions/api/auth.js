// Mr. K Scores 帳號系統（Cloudflare Pages Function + D1）
// email 驗證碼登入（Resend 寄）、綁手機號查重、點數（新帳號送 10 點、
// 邀請代碼制：每帳號一組 6 碼邀請碼，新帳號註冊後 48 小時內兌換他人代碼
// 雙方各 +10 點、每帳號只能兌換一次、邀請人最多成功 10 次＝100 點、
// 1 點 = 1 頁）、全站每月免費總量上限。
//
// 儲存選 D1 不選 KV：email/手機號需要唯一性保證、點數扣減需要條件更新，
// KV 是最終一致性、無唯一約束，防刷與扣點都會出競態。D1 免費額度
// （5GB、每日 500 萬列讀 / 10 萬列寫）對引流期綽綽有餘。
//
// 上線前設定（dashboard 手動）：
//   1. Workers & Pages → D1 → 建資料庫 mrkscores
//   2. Pages 專案 mrkscores → Settings → Bindings → D1 綁定，變數名 DB
//   3. 選填變數 FREE_MONTHLY_CAP（每月免費總頁數，預設 500）
// 未綁 DB 時回 503，前端自動退回原型模擬模式。
// 寄件人：RESEND_FROM（網域驗證完成前 hello@mrkscores.com 寄不出去，
// 失敗時自動改用 onboarding@resend.dev 重寄一次）。

const SIGNUP_POINTS = 10;
const INVITE_POINTS = 10;              // 兌換成功雙方各得
const INVITE_MAX = 10;                 // 邀請人最多成功兌換次數（100 點）
const REDEEM_WINDOW_MS = 48 * 3600 * 1000; // 新帳號註冊後兌換期限
const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 無 0/O/1/I 易混字元
const INVITE_CODE_RE = /^[A-HJ-NP-Z2-9]{6}$/;
const CODE_TTL_MS = 10 * 60 * 1000;
const SESSION_TTL_MS = 30 * 24 * 3600 * 1000;

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

async function sha256(s) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
const rand = n => [...crypto.getRandomValues(new Uint8Array(n))].map(b => b.toString(16).padStart(2, '0')).join('');
const normEmail = e => String(e ?? '').trim().toLowerCase();
const normName = n => { const s = String(n ?? '').trim(); return s && [...s].length <= 30 ? s : null; };
const normPhone = p => String(p ?? '').replace(/[^\d+]/g, '').replace(/^\+?1(\d{10})$/, '+1$1');
const monthKey = () => new Date().toISOString().slice(0, 7);

async function ensureSchema(db) {
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS users(
      email TEXT PRIMARY KEY, phone TEXT UNIQUE, points INTEGER NOT NULL DEFAULT 0,
      invite_code TEXT UNIQUE, invite_count INTEGER NOT NULL DEFAULT 0,
      invite_earned INTEGER NOT NULL DEFAULT 0,
      redeemed_invite INTEGER NOT NULL DEFAULT 0, redeemed_code TEXT,
      name TEXT, created INTEGER)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS codes(
      email TEXT PRIMARY KEY, hash TEXT, expires INTEGER, attempts INTEGER DEFAULT 0, sent_at INTEGER, sent_day TEXT, sent_count INTEGER DEFAULT 0)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS sessions(
      token_hash TEXT PRIMARY KEY, email TEXT, expires INTEGER)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS monthly_usage(
      month TEXT PRIMARY KEY, pages_used INTEGER NOT NULL DEFAULT 0)`),
  ]);
  // 舊原型 schema 遷移（欄位已存在會丟錯，忽略即可；正式上線前未有真實用戶）
  for (const col of ['invite_code TEXT', 'invite_count INTEGER NOT NULL DEFAULT 0',
    'invite_earned INTEGER NOT NULL DEFAULT 0', 'redeemed_invite INTEGER NOT NULL DEFAULT 0',
    'redeemed_code TEXT', 'name TEXT']) {
    try { await db.prepare(`ALTER TABLE users ADD COLUMN ${col}`).run(); } catch {}
  }
  try { await db.prepare('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_invite_code ON users(invite_code)').run(); } catch {}
}

async function sendCode(env, email, code) {
  const send = from => fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from, to: [email],
      subject: `凱爺抄譜驗證碼：${code}`,
      text: `${code}\n\n請回到剛才的頁面，輸入這組驗證碼。10 分鐘內有效。\n\n— 凱爺抄譜 Mr. K Scores`,
    }),
  });
  let res = await send(env.RESEND_FROM || '凱爺抄譜 Mr. K Scores <onboarding@resend.dev>');
  if (!res.ok && env.RESEND_FROM) res = await send('凱爺抄譜 Mr. K Scores <onboarding@resend.dev>');
  return res.ok;
}

async function authUser(db, request) {
  const token = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) return null;
  const row = await db.prepare(
    'SELECT u.* FROM sessions s JOIN users u ON u.email=s.email WHERE s.token_hash=? AND s.expires>?'
  ).bind(await sha256(token), Date.now()).first();
  return row || null;
}

const publicUser = u => ({
  email: u.email, name: u.name || null, phone: u.phone || null, points: u.points,
  code: u.invite_code, inviteCode: u.invite_code,
  earned: u.invite_earned || 0, redeemedCount: u.invite_count || 0,
  remaining: Math.max(0, INVITE_MAX - (u.invite_count || 0)),
  redeemed: !!u.redeemed_invite, createdAt: u.created,
});

async function genInviteCode(db) {
  for (let i = 0; i < 50; i++) {
    const bytes = crypto.getRandomValues(new Uint8Array(6));
    const code = [...bytes].map(b => INVITE_ALPHABET[b % INVITE_ALPHABET.length]).join('');
    const taken = await db.prepare('SELECT email FROM users WHERE invite_code=?').bind(code).first();
    if (!taken) return code;
  }
  throw new Error('invite_code_gen_failed');
}

export async function onRequestPost({ request, env }) {
  if (!env.DB) return json({ error: 'not_configured', message: '帳號系統尚未接上資料庫（原型模擬中）' }, 503);
  const db = env.DB;
  await ensureSchema(db);
  let body;
  try { body = await request.json(); } catch { return json({ error: 'bad_json' }, 400); }
  const action = body.action;

  if (action === 'request-code') {
    const email = normEmail(body.email);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: 'bad_email', message: 'email 格式不對' }, 400);
    if (!normName(body.name))
      return json({ error: 'name_required', message: '先填帳戶名稱，凱爺才知道怎麼稱呼你。' }, 400);
    const existing = await db.prepare('SELECT email FROM users WHERE email=?').bind(email).first();
    const now = Date.now(), today = new Date().toISOString().slice(0, 10);
    const prev = await db.prepare('SELECT * FROM codes WHERE email=?').bind(email).first();
    if (prev && now - prev.sent_at < 60 * 1000) return json({ error: 'too_fast', message: '一分鐘後再寄一次' }, 429);
    if (prev && prev.sent_day === today && prev.sent_count >= 5)
      return json({ error: 'daily_cap', message: '今天寄太多次了，明天再來' }, 429);
    const code = String(100000 + Math.floor(Math.random() * 900000));
    await db.prepare(`INSERT INTO codes(email,hash,expires,attempts,sent_at,sent_day,sent_count)
      VALUES(?,?,?,?,?,?,?) ON CONFLICT(email) DO UPDATE SET hash=excluded.hash,expires=excluded.expires,
      attempts=0,sent_at=excluded.sent_at,sent_day=excluded.sent_day,
      sent_count=CASE WHEN codes.sent_day=excluded.sent_day THEN codes.sent_count+1 ELSE 1 END`)
      .bind(email, await sha256(email + ':' + code), now + CODE_TTL_MS, 0, now, today, 1).run();
    if (!env.RESEND_API_KEY || !(await sendCode(env, email, code)))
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
    const isNew = !user, name = normName(body.name);
    if (!name) // 不消耗驗證碼，填好名稱再按一次登入即可
      return json({ error: 'name_required', message: '先填帳戶名稱，凱爺才知道怎麼稱呼你。' }, 400);
    await db.prepare('DELETE FROM codes WHERE email=?').bind(email).run();
    if (isNew) {
      // 邀請碼註冊即生成、永久不變；?ref= 連結只在前端預填兌換欄，
      // 兌換一律走 redeem 動作（48 小時窗內由新帳號本人確認）。
      const inviteCode = await genInviteCode(db);
      await db.prepare('INSERT INTO users(email,name,points,invite_code,created) VALUES(?,?,?,?,?)')
        .bind(email, name, SIGNUP_POINTS, inviteCode, Date.now()).run();
      user = await db.prepare('SELECT * FROM users WHERE email=?').bind(email).first();
    } else if (name !== user.name) { // 登入填的名稱直接覆蓋
      await db.prepare('UPDATE users SET name=? WHERE email=?').bind(name, email).run();
      user = await db.prepare('SELECT * FROM users WHERE email=?').bind(email).first();
    }
    const token = rand(32);
    await db.prepare('INSERT INTO sessions(token_hash,email,expires) VALUES(?,?,?)')
      .bind(await sha256(token), email, Date.now() + SESSION_TTL_MS).run();
    return json({ ok: true, token, isNew, user: publicUser(user) });
  }

  const user = await authUser(db, request);
  if (!user) return json({ error: 'unauthorized', message: '先登入' }, 401);

  if (action === 'me') return json({ ok: true, user: publicUser(user) });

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
    // 雙方入帳同一 batch，條件互相把關：任一條件競態下不成立，兩邊都不入帳。
    const results = await db.batch([
      db.prepare(`UPDATE users SET points=points+?, redeemed_invite=1, redeemed_code=?
        WHERE email=? AND redeemed_invite=0 AND created>?
          AND EXISTS(SELECT 1 FROM users WHERE invite_code=? AND invite_count<? AND email<>?)`)
        .bind(INVITE_POINTS, code, user.email, cutoff, code, INVITE_MAX, user.email),
      db.prepare(`UPDATE users SET points=points+?, invite_count=invite_count+1,
          invite_earned=invite_earned+?
        WHERE email=? AND invite_count<?
          AND EXISTS(SELECT 1 FROM users WHERE email=? AND redeemed_invite=1 AND redeemed_code=?)`)
        .bind(INVITE_POINTS, INVITE_POINTS, inviter.email, INVITE_MAX, user.email, code),
    ]);
    if (!results[0].meta.changes || !results[1].meta.changes)
      return json({ error: 'inviter_full', message: '這組代碼的邀請次數已經用完了（10 次）' }, 409);
    const fresh = await db.prepare('SELECT * FROM users WHERE email=?').bind(user.email).first();
    return json({ ok: true, gained: INVITE_POINTS, user: publicUser(fresh) });
  }

  if (action === 'spend') {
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
    const upd = await db.prepare('UPDATE users SET points=points-? WHERE email=? AND points>=?')
      .bind(allowed, user.email, allowed).run();
    if (!upd.meta.changes) return json({ error: 'no_points', message: '點數用完了' }, 402);
    await db.prepare('UPDATE monthly_usage SET pages_used=pages_used+? WHERE month=?').bind(allowed, month).run();
    const fresh = await db.prepare('SELECT * FROM users WHERE email=?').bind(user.email).first();
    return json({ ok: true, usedPoints: allowed, user: publicUser(fresh) });
  }

  return json({ error: 'unknown_action' }, 400);
}

export async function onRequestGet({ env }) {
  return json({ ok: true, configured: !!env.DB, signupPoints: SIGNUP_POINTS,
    invitePoints: INVITE_POINTS, inviteMax: INVITE_MAX,
    redeemWindowHours: REDEEM_WINDOW_MS / 3600000,
    monthlyCap: Number(env.FREE_MONTHLY_CAP || 500) });
}
