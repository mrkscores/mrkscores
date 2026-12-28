// Mr. K Scores 平台共用後端（Cloudflare Pages Functions + D1）
// auth / orders / stripe webhook 等 API 共用：回應、雜湊、schema、
// 登入驗證、點數包定價、訂單點數計算、點數流水（ledger）寫入。
//
// 點數流水冪等原則：point_ledger 有 partial unique index (kind, ref)
// WHERE ref IS NOT NULL。凡是「同一事件只能入帳一次」的 kind，ref 必須
// 全域唯一（例：signup ref=email、stripe ref=checkout session id、order ref=order_id、
// invite_reward ref=redeemer email）。ledgerInsertStmt 用 INSERT OR IGNORE，
// 重送／重試不會重複入帳。ref=NULL 的流水不做冪等（每次都寫一筆）。

export const SIGNUP_POINTS = 10;   // 新帳號註冊送點
export const INVITE_POINTS = 5;   // 邀請兌換成功雙方各得
export const INVITE_MAX = 5;       // 邀請人最多成功兌換次數（共 25 點）

// 買點包：點數 -> 美金 cents（10點$9.50 / 30點$25.50 / 50點$37.50 / 100點$70）
export const PACKS = Object.freeze({ 10: 950, 30: 2550, 50: 3750, 100: 7000 });

// 訂單格式係數（以百分之一為單位做整數運算，避免浮點 ceil 誤差，
// 例 5 頁 ×1.4 必須剛好 7 點）：
//   pdf = ×1.00；pdf+forscore / pdf+goodnotes = ×1.25；
//   all / three / pdf+forscore+goodnotes = ×1.40
const FORMAT_FACTOR100 = Object.freeze({
  'pdf': 100,
  'pdf+forscore': 125,
  'pdf+goodnotes': 125,
  'all': 140,
  'three': 140,
  'pdf+forscore+goodnotes': 140,
});

// 訂單所需點數 = pages × 係數，五捨六入（小數 ≤.5 捨、≥.6 入；站長 2026-12-26 定案，對客人友善）。未知格式或頁數不合法回 null。
export function pointsForOrder(pages, format) {
  const factor = FORMAT_FACTOR100[String(format ?? '').trim().toLowerCase()];
  const p = Number(pages);
  if (!factor || !Number.isInteger(p) || p < 1) return null;
  return Math.floor((p * factor + 40) / 100);
}

export const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

export async function sha256(s) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// 建完整 schema（冪等，每次請求呼叫安全）。舊原型表以 ALTER 補欄位遷移，
// 欄位已存在會丟錯，逐一忽略即可（正式上線前未有真實用戶，補欄位不遺失資料）。
export async function ensureSchema(db) {
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS users(
      email TEXT PRIMARY KEY, phone TEXT UNIQUE, points INTEGER NOT NULL DEFAULT 0,
      invite_code TEXT UNIQUE, invite_count INTEGER NOT NULL DEFAULT 0,
      invite_earned INTEGER NOT NULL DEFAULT 0,
      redeemed_invite INTEGER NOT NULL DEFAULT 0, redeemed_code TEXT,
      name TEXT, created INTEGER)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS codes(
      email TEXT PRIMARY KEY, hash TEXT, expires INTEGER, attempts INTEGER DEFAULT 0,
      sent_at INTEGER, sent_day TEXT, sent_count INTEGER DEFAULT 0)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS sessions(
      token_hash TEXT PRIMARY KEY, email TEXT, expires INTEGER)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS monthly_usage(
      month TEXT PRIMARY KEY, pages_used INTEGER NOT NULL DEFAULT 0)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS point_ledger(
      id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL,
      delta INTEGER NOT NULL, balance_after INTEGER,
      kind TEXT NOT NULL, ref TEXT, created INTEGER NOT NULL)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS orders(
      id TEXT PRIMARY KEY, email TEXT NOT NULL, status TEXT NOT NULL,
      language TEXT, format TEXT, pages INTEGER, points INTEGER, highlight_role TEXT, ipa INTEGER NOT NULL DEFAULT 0,
      original_key TEXT, original_name TEXT, created INTEGER, updated INTEGER)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS order_files(
      order_id TEXT NOT NULL, kind TEXT NOT NULL, r2_key TEXT,
      file_name TEXT, content_type TEXT, size INTEGER, created INTEGER,
      PRIMARY KEY(order_id, kind))`),
    db.prepare(`CREATE TABLE IF NOT EXISTS stripe_events(
      event_id TEXT PRIMARY KEY, email TEXT, points INTEGER,
      credited INTEGER NOT NULL DEFAULT 0, created INTEGER)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS rate_hits(
      bucket TEXT NOT NULL, created INTEGER NOT NULL)`),
    db.prepare('CREATE INDEX IF NOT EXISTS idx_rate_hits_bucket_created ON rate_hits(bucket, created)'),
    db.prepare(`CREATE TABLE IF NOT EXISTS passkeys(
      credential_id TEXT PRIMARY KEY, email TEXT NOT NULL,
      public_key TEXT NOT NULL, sign_count INTEGER NOT NULL DEFAULT 0,
      created INTEGER NOT NULL)`),
    db.prepare('CREATE INDEX IF NOT EXISTS idx_passkeys_email ON passkeys(email)'),
    db.prepare(`CREATE TABLE IF NOT EXISTS auth_challenges(
      challenge TEXT PRIMARY KEY, email TEXT, kind TEXT NOT NULL, expires INTEGER NOT NULL)`),
    // 流水冪等：同一 (kind, ref) 只能有一筆；ref NULL 不受限。
    db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS idx_point_ledger_kind_ref
      ON point_ledger(kind, ref) WHERE ref IS NOT NULL`),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_point_ledger_email_created
      ON point_ledger(email, created DESC, id DESC)`),
    db.prepare('CREATE INDEX IF NOT EXISTS idx_orders_email_created ON orders(email, created DESC)'),
    db.prepare('CREATE INDEX IF NOT EXISTS idx_orders_status_created ON orders(status, created DESC)'),
    db.prepare('CREATE INDEX IF NOT EXISTS idx_sessions_email ON sessions(email)'),
    db.prepare('CREATE INDEX IF NOT EXISTS idx_stripe_events_email ON stripe_events(email)'),
  ]);
  // 舊原型 schema 遷移：補上後來新增的欄位（已存在丟錯，忽略）。
  for (const [table, col] of [
    ['users', 'phone TEXT'], ['users', 'invite_code TEXT'],
    ['users', 'invite_count INTEGER NOT NULL DEFAULT 0'],
    ['users', 'invite_earned INTEGER NOT NULL DEFAULT 0'],
    ['users', 'redeemed_invite INTEGER NOT NULL DEFAULT 0'],
    ['users', 'redeemed_code TEXT'], ['users', 'name TEXT'],
    ['users', 'created INTEGER'],
    ['orders', 'highlight_role TEXT'], ['orders', 'ipa INTEGER NOT NULL DEFAULT 0'],
    ['codes', 'attempts INTEGER DEFAULT 0'], ['codes', 'sent_at INTEGER'],
    ['codes', 'sent_day TEXT'], ['codes', 'sent_count INTEGER DEFAULT 0'],
  ]) {
    try { await db.prepare(`ALTER TABLE ${table} ADD COLUMN ${col}`).run(); } catch {}
  }
  try { await db.prepare('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_invite_code ON users(invite_code)').run(); } catch {}
}

// 以 Authorization: Bearer <token> 查登入用戶；無效／過期回 null。
export async function authUser(db, request) {
  const token = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) return null;
  const row = await db.prepare(
    'SELECT u.* FROM sessions s JOIN users u ON u.email=s.email WHERE s.token_hash=? AND s.expires>?'
  ).bind(await sha256(token), Date.now()).first();
  return row || null;
}

// 對外用戶物件（前端契約，欄位名勿改）。
export const publicUser = u => ({
  email: u.email, name: u.name || null, phone: u.phone || null, points: u.points,
  code: u.invite_code, inviteCode: u.invite_code,
  earned: u.invite_earned || 0, redeemedCount: u.invite_count || 0,
  remaining: Math.max(0, INVITE_MAX - (u.invite_count || 0)),
  redeemed: !!u.redeemed_invite, createdAt: u.created,
});

// 點數流水寫入 statement（可放進 db.batch 與點數更新同交易）。
//   email / delta / kind 必填；ref 做冪等鍵（同 kind+ref 重複寫入被忽略）；
//   created 預設現在（ms epoch）。
//   balanceAfter：異動後餘額。傳數字直接寫入；傳 null/undefined 時在
//     statement 執行當下讀 users.points（放進 batch 且排在點數 UPDATE 之後，
//     讀到的就是異動後餘額，不受先前讀取快照過期影響）。
//   guard / guardBinds（選填）：SQL 條件字串（可用 ? 佔位），條件不成立
//     就不寫流水。用於「點數更新的條件沒成立就不該有流水」的 batch，
//     例 redeem 失敗時兩邊都不留流水。guard 由呼叫端寫死、勿拼用戶輸入。
export function ledgerInsertStmt(db, { email, delta, balanceAfter = null, kind, ref = null, created = Date.now(), guard = null, guardBinds = [] }) {
  if (balanceAfter != null && !guard) {
    return db.prepare(`INSERT OR IGNORE INTO point_ledger(email,delta,balance_after,kind,ref,created)
      VALUES(?,?,?,?,?,?)`).bind(email, delta, balanceAfter, kind, ref, created);
  }
  return db.prepare(`INSERT OR IGNORE INTO point_ledger(email,delta,balance_after,kind,ref,created)
    SELECT ?,?,COALESCE(?,(SELECT points FROM users WHERE email=?)),?,?,?
    WHERE ${guard || '1'}`)
    .bind(email, delta, balanceAfter, email, kind, ref, created, ...guardBinds);
}

// ---------------------------------------------------------------- 管理員認證
// 零人工鑰匙：管理員用一般登入 session（Authorization Bearer）進 admin API，
// email 須在 env.ADMIN_EMAIL 名單內（逗號分隔多個）；未設時預設
// hello@mrkscores.com（驗證碼經 Email Routing 轉寄到個人信箱）。
// env.ADMIN_TOKEN + header x-admin-token 保留為可選備援：有設才比對，
// 未設絕不因此 503。回 null = 通過；否則回 Response 直接 return。
// 呼叫前 handler 須先 ensureSchema（authUser 查 sessions 表）。
export function adminEmails(env) {
  const raw = String(env?.ADMIN_EMAIL ?? '').split(',')
    .map(e => e.trim().toLowerCase()).filter(Boolean);
  return raw.length ? raw : ['hello@mrkscores.com'];
}

export async function authorizeAdmin(request, env) {
  // 可選備援：舊 x-admin-token（只在 env 有設 ADMIN_TOKEN 時才認）
  if (env?.ADMIN_TOKEN) {
    const provided = request.headers.get('x-admin-token') || '';
    if (provided) {
      const [a, b] = await Promise.all([sha256(provided), sha256(String(env.ADMIN_TOKEN))]);
      let diff = a.length ^ b.length;
      for (let i = 0; i < Math.max(a.length, b.length); i++)
        diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
      if (diff === 0) return null;
    }
  }
  const user = env?.DB ? await authUser(env.DB, request) : null;
  if (!user) {
    return json({ ok: false, error: 'unauthorized',
      message: '先回首頁用管理員信箱登入，再回來載入訂單。' }, 401);
  }
  if (!adminEmails(env).includes(String(user.email ?? '').trim().toLowerCase())) {
    return json({ ok: false, error: 'forbidden',
      message: '這個帳號不是管理員。先回首頁用管理員信箱登入，再回來載入訂單。' }, 403);
  }
  return null;
}
