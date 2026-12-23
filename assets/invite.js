/* 凱爺抄譜 邀請朋友（代碼制）：每帳號一組 6 碼邀請碼；新帳號註冊後 48 小時內
   兌換他人代碼，雙方各 +10 K點；邀請人最多成功 10 次（100 K點）。
   共用元件：帳號面板禮物鈕＋兌換欄、邀請 sheet、下載頁邀請卡、帳號 sheet（points/pay）。
   設定 window.MrkInviteConfig = {heroImg, protoSim, simAcceptAny, getUser, setUser, onChange, onLogin} */
(function () {
  "use strict";
  if (window.MrkInvite) return;
  var cfg = window.MrkInviteConfig || {};
  var ALPH = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; /* 無 0/O/1/I */
  var CODE_RE = /^[A-HJ-NP-Z2-9]{6}$/;
  var WINDOW_MS = 48 * 3600 * 1000, MAX = 10, PTS = 10;

  var T = {
    tc: { invite: "邀請朋友", account: "我的帳號", balance: "目前餘額", logout: "登出", buyK: "買 K點",
      helloMusician: "你好，音樂家", greet: function (n) { return "你好，" + n; }, nameLabel: "帳戶名稱", namePh: "凱爺該怎麼稱呼你？",
      nameSave: "儲存", nameEdit: "✎ 編輯帳戶名稱", nameNeed: "填個名稱吧，1–30 字。",
      loginFirst: "先登入凱爺帳號", loginSub: "登入後就有你的專屬邀請碼，新帳號再送 10 K點。",
      desc: function (r) { return "邀請好友一起唱！朋友註冊後 48 小時內兌換你的代碼，你們雙方各得 10 K點。還剩 " + r + " 次機會。"; },
      descFull: "你的邀請機會已經用完啦，10 位朋友都兌換成功，100 K點全數入帳。謝謝你幫凱爺傳話！",
      earned: function (x) { return "你已獲得 " + x + " K點"; },
      friends: function (n) { return n ? n + " 位朋友已兌換你的代碼。" : "還沒有朋友兌換——把代碼傳給第一位朋友吧。"; },
      copyCode: "複製邀請碼", copied: "複製好了", copyLink: "複製連結",
      share: "分享", sms: "訊息", wechat: "WeChat", wa: "WhatsApp", messenger: "Messenger", line: "LINE",
      wechatToast: "文案已複製，貼到微信傳給朋友吧",
      msgrToast: "文案已複製，貼到 Messenger 傳給朋友吧",
      copyFail: function (c) { return "複製沒成功，你的邀請碼是 " + c + "，長按上方代碼手動複製吧"; },
      shareText: function (c, u) { return "我用凱爺抄譜把歌詞翻譯抄在樂句上方，唱之前先看懂自己在唱什麼。註冊後 48 小時內兌換我的邀請碼 " + c + "，我們各得 10 K點（抄 10 頁譜）：\n" + u; },
      redeemTitle: "兌換邀請碼", redeemPh: "輸入朋友的 6 碼代碼", redeemBtn: "兌換 +10 K點",
      redeemHint: function (h) { return "新帳號限定：註冊後 48 小時內有效，還剩約 " + h + " 小時。"; },
      redeemedDone: "已兌換邀請碼，+10 K點入帳 ✓",
      redeemExpired: "兌換期限已過（註冊後 48 小時內）。你自己的邀請碼還是可以邀朋友喔。",
      redeemOk: "兌換成功！你和朋友各 +10 K點 🎁",
      errFormat: "代碼是 6 碼英文字母＋數字，再檢查一下。", errOwn: "這是你自己的代碼，要填朋友的喔。",
      errAlready: "你已經兌換過邀請碼了，一個帳號只能兌換一次。",
      errExpired: "超過註冊後 48 小時了，沒辦法再兌換。",
      errFull: "這組代碼的邀請次數已經用完了（10 次）。", errNotFound: "找不到這組代碼，再核對一次。",
      errGeneric: "兌換沒成功，稍後再試一次。",
      cardTitle: "邀請朋友，雙方各得 10 K點",
      cardDesc: "朋友註冊後 48 小時內兌換你的代碼，你們各得 10 K點——等於各免費抄 10 頁譜。",
      cardBtn: "邀請朋友", yourCode: "你的邀請碼",
      deskTitle: "凱爺書桌", deskSub: "進去坐坐，翻翻凱爺抄好的譜。",
      simFriend: "原型模擬：一位朋友兌換了我的代碼", simFull: "已滿 10 次（原型）" },
    sc: { invite: "邀请朋友", account: "我的账号", balance: "目前余额", logout: "登出", buyK: "买 K点",
      helloMusician: "你好，音乐家", greet: function (n) { return "你好，" + n; }, nameLabel: "账户名称", namePh: "凯爷该怎么称呼你？",
      nameSave: "保存", nameEdit: "✎ 编辑账户名称", nameNeed: "填个名称吧，1–30 字。",
      loginFirst: "先登录凯爷账号", loginSub: "登录后就有你的专属邀请码，新账号再送 10 K点。",
      desc: function (r) { return "邀请好友一起唱！朋友注册后 48 小时内兑换你的代码，你们双方各得 10 K点。还剩 " + r + " 次机会。"; },
      descFull: "你的邀请机会已经用完啦，10 位朋友都兑换成功，100 K点全数入账。谢谢你帮凯爷传话！",
      earned: function (x) { return "你已获得 " + x + " K点"; },
      friends: function (n) { return n ? n + " 位朋友已兑换你的代码。" : "还没有朋友兑换——把代码传给第一位朋友吧。"; },
      copyCode: "复制邀请码", copied: "复制好了", copyLink: "复制链接",
      share: "分享", sms: "信息", wechat: "WeChat", wa: "WhatsApp", messenger: "Messenger", line: "LINE",
      wechatToast: "文案已复制，贴到微信传给朋友吧",
      msgrToast: "文案已复制，贴到 Messenger 传给朋友吧",
      copyFail: function (c) { return "复制没成功，你的邀请码是 " + c + "，长按上方代码手动复制吧"; },
      shareText: function (c, u) { return "我用凯爷抄谱把歌词翻译抄在乐句上方，唱之前先看懂自己在唱什么。注册后 48 小时内兑换我的邀请码 " + c + "，我们各得 10 K点（抄 10 页谱）：\n" + u; },
      redeemTitle: "兑换邀请码", redeemPh: "输入朋友的 6 码代码", redeemBtn: "兑换 +10 K点",
      redeemHint: function (h) { return "新账号限定：注册后 48 小时内有效，还剩约 " + h + " 小时。"; },
      redeemedDone: "已兑换邀请码，+10 K点入账 ✓",
      redeemExpired: "兑换期限已过（注册后 48 小时内）。你自己的邀请码还是可以邀朋友喔。",
      redeemOk: "兑换成功！你和朋友各 +10 K点 🎁",
      errFormat: "代码是 6 码英文字母＋数字，再检查一下。", errOwn: "这是你自己的代码，要填朋友的喔。",
      errAlready: "你已经兑换过邀请码了，一个账号只能兑换一次。",
      errExpired: "超过注册后 48 小时了，没办法再兑换。",
      errFull: "这组代码的邀请次数已经用完了（10 次）。", errNotFound: "找不到这组代码，再核对一次。",
      errGeneric: "兑换没成功，稍后再试一次。",
      cardTitle: "邀请朋友，双方各得 10 K点",
      cardDesc: "朋友注册后 48 小时内兑换你的代码，你们各得 10 K点——等于各免费抄 10 页谱。",
      cardBtn: "邀请朋友", yourCode: "你的邀请码",
      deskTitle: "凯爷书桌", deskSub: "进去坐坐，翻翻凯爷抄好的谱。",
      simFriend: "原型模拟：一位朋友兑换了我的代码", simFull: "已满 10 次（原型）" },
    en: { invite: "Invite friends", account: "My account", balance: "Balance", logout: "Log out", buyK: "Buy K points",
      helloMusician: "Hello, musician", greet: function (n) { return "Hello, " + n; }, nameLabel: "Account name", namePh: "What should Mr. K call you?",
      nameSave: "Save", nameEdit: "✎ Edit account name", nameNeed: "Add a name — 1 to 30 characters.",
      loginFirst: "Log in to Mr. K first", loginSub: "Log in to get your own invite code — new accounts also get 10 free K points.",
      desc: function (r) { return "Invite a friend to sing along! When they redeem your code within 48 hours of signing up, you each get 10 K points. " + r + (r === 1 ? " invite" : " invites") + " left."; },
      descFull: "All 10 of your invites have been redeemed — 100 K points earned. Thank you for spreading the word!",
      earned: function (x) { return "You've earned " + x + " K points"; },
      friends: function (n) { return n ? n + (n === 1 ? " friend has" : " friends have") + " redeemed your code." : "No redemptions yet — send your code to a friend."; },
      copyCode: "Copy invite code", copied: "Copied", copyLink: "Copy link",
      share: "Share", sms: "Messages", wechat: "WeChat", wa: "WhatsApp", messenger: "Messenger", line: "LINE",
      wechatToast: "Invite copied — paste it into WeChat to send to a friend",
      msgrToast: "Invite copied — paste it into Messenger to send to a friend",
      copyFail: function (c) { return "Copy didn't work — your code is " + c + ". Long-press the code above to copy it manually."; },
      shareText: function (c, u) { return "I use Mr. K Scores to write lyric translations above every phrase, so I know what I'm singing. Redeem my invite code " + c + " within 48 hours of signing up and we each get 10 K points (10 pages copied free):\n" + u; },
      redeemTitle: "Redeem an invite code", redeemPh: "Friend's 6-character code", redeemBtn: "Redeem +10 K points",
      redeemHint: function (h) { return "New accounts only: valid within 48 hours of signup — about " + h + (h === 1 ? " hour" : " hours") + " left."; },
      redeemedDone: "Invite code redeemed — +10 K points added ✓",
      redeemExpired: "The 48-hour redemption window has passed. Your own code can still invite friends.",
      redeemOk: "Redeemed! You and your friend each get +10 K points 🎁",
      errFormat: "Codes are 6 letters/digits — check it once more.", errOwn: "That's your own code — enter a friend's.",
      errAlready: "You've already redeemed an invite code; one per account.",
      errExpired: "More than 48 hours since signup — redemption has closed.",
      errFull: "That code has used all 10 invites.", errNotFound: "We couldn't find that code — check it once more.",
      errGeneric: "Redemption didn't go through — try again in a bit.",
      cardTitle: "Invite a friend — you each get 10 K points",
      cardDesc: "When a friend redeems your code within 48 hours of signing up, you each get 10 K points — 10 pages copied free.",
      cardBtn: "Invite friends", yourCode: "Your invite code",
      deskTitle: "Mr. K's Desk", deskSub: "Come in, sit a while, and flip through scores Mr. K has copied.",
      simFriend: "Prototype: simulate a friend redeeming my code", simFull: "All 10 used (prototype)" }
  };
  function lang() {
    try { var s = localStorage.getItem("mrk-lang"); if (s === "sc" || s === "tc" || s === "en") return s; } catch (e) {}
    var list = (navigator.languages && navigator.languages.length) ? navigator.languages : [navigator.language || ""];
    var tag = String(list[0] || "").toLowerCase();
    if (tag.indexOf("zh") === 0) return (tag.indexOf("hant") > -1 || /-(tw|hk|mo)(-|$)/.test(tag)) ? "tc" : "sc";
    return "en";
  }
  var t = function () { return T[lang()]; };

  /* ---------- 帳號狀態：本機模擬 DB 或正式 API ---------- */
  var simDB = function () { try { return JSON.parse(localStorage.getItem("mrk-sim-db") || '{"users":{},"phones":{},"usage":{}}'); } catch (e) { return { users: {}, phones: {}, usage: {} }; } };
  var simSave = function (d) { try { localStorage.setItem("mrk-sim-db", JSON.stringify(d)); } catch (e) {} };
  var token = function () { try { return localStorage.getItem("mrk-token"); } catch (e) { return null; } };
  var isSim = function () { var tk = token(); return !tk || tk.indexOf("sim:") === 0; };
  function genCode(db) {
    var taken = {}; Object.keys(db.users || {}).forEach(function (k) { var u = db.users[k]; if (u.inviteCode) taken[u.inviteCode] = 1; });
    for (var i = 0; i < 200; i++) {
      var c = ""; for (var j = 0; j < 6; j++) c += ALPH[Math.floor(Math.random() * ALPH.length)];
      if (!taken[c]) return c;
    }
    return "K" + Date.now().toString(36).toUpperCase().slice(-5);
  }
  function normalizeSim(u, db) {
    var dirty = false;
    if (!u.inviteCode || !CODE_RE.test(u.inviteCode)) { u.inviteCode = genCode(db); dirty = true; }
    if (u.refCode !== u.inviteCode) { u.refCode = u.inviteCode; dirty = true; }
    if (!u.createdAt) { u.createdAt = u.created || Date.now(); dirty = true; }
    if (typeof u.inviteCount !== "number") { u.inviteCount = 0; dirty = true; }
    if (typeof u.inviteEarned !== "number") { u.inviteEarned = u.inviteCount * PTS; dirty = true; }
    if (typeof u.redeemedInvite !== "boolean") { u.redeemedInvite = false; dirty = true; }
    return dirty;
  }
  function vm() {
    var tk = token();
    if (tk && tk.indexOf("sim:") === 0) {
      var db = simDB(), u = db.users[tk.slice(4)];
      if (!u) return null;
      if (normalizeSim(u, db)) simSave(db);
      return { email: u.email, name: u.name || "", points: u.points, code: u.inviteCode, count: u.inviteCount,
        earned: u.inviteEarned, remaining: Math.max(0, MAX - u.inviteCount),
        redeemed: !!u.redeemedInvite, createdAt: u.createdAt };
    }
    if (tk && cfg.getUser) {
      var a = cfg.getUser(); if (!a) return null;
      var count = (typeof a.redeemedCount === "number") ? a.redeemedCount : (a.inviteCount || 0);
      return { email: a.email, name: a.name || "", points: a.points, code: a.code || a.inviteCode || a.refCode || "",
        count: count, earned: (typeof a.earned === "number") ? a.earned : count * PTS,
        remaining: (typeof a.remaining === "number") ? a.remaining : Math.max(0, MAX - count),
        redeemed: !!a.redeemed, createdAt: a.createdAt || a.created || Date.now() };
    }
    return null;
  }
  function changed() {
    renderAll();
    if (cfg.onChange) try { cfg.onChange(); } catch (e) {}
    try { window.dispatchEvent(new CustomEvent("mrk-invite-change")); } catch (e) {}
  }
  function goLogin() {
    closeSheets();
    if (cfg.onLogin) cfg.onLogin();
    else if (window.__mrkShowOrder) window.__mrkShowOrder();
    else location.href = "../order/";
  }

  /* ---------- ?ref=CODE 預填兌換欄 ---------- */
  try {
    var refParam = (new URLSearchParams(location.search).get("ref") || "").toUpperCase();
    if (CODE_RE.test(refParam)) localStorage.setItem("mrk-ref-code", refParam);
  } catch (e) {}
  var redeemMsg = "", redeemMsgOk = false, typedCode = "";
  function prefill() {
    if (typedCode) return typedCode;
    try { return localStorage.getItem("mrk-ref-code") || ""; } catch (e) { return ""; }
  }

  /* ---------- 樣式 ---------- */
  var css = [
    ".mki-gift{display:flex;align-items:center;gap:12px;width:100%;margin-top:16px;padding:15px 16px;border-radius:16px;border:1px solid rgba(240,212,138,.55);background:rgba(240,212,138,.12);color:#f7efdb;font:inherit;font-size:17px;font-weight:800;cursor:pointer;text-align:left;transition:background 60ms,transform 60ms}",
    ".mki-gift:hover{background:rgba(240,212,138,.22)}.mki-gift:active{transform:translateY(1px)}",
    ".mki-gift svg{width:26px;height:26px;color:#f0d48a;flex:none}.mki-gift .chev{margin-left:auto;color:#f0d48a;font-weight:900}",
    ".mki-gift small{display:block;font-size:13px;font-weight:600;color:#cfe0d4;margin-top:2px}",
    ".mki-redeem{margin-top:18px}.mki-redeem label{display:block;font-weight:800;font-size:15px;margin-bottom:6px;color:#f7efdb}",
    ".mki-redeem .row{display:flex;gap:8px}.mki-redeem input{flex:1;min-width:0;margin:0;padding:13px 14px;border-radius:12px;border:1.5px solid rgba(240,212,138,.5);background:rgba(255,255,255,.1);color:#f7efdb;font:inherit;font-size:17px;font-weight:800;letter-spacing:.22em;text-transform:uppercase}",
    ".mki-redeem input::placeholder{letter-spacing:0;text-transform:none;font-weight:600;color:#a9bda9;font-size:14px}",
    ".mki-redeem button{flex:none;padding:13px 16px;border:0;border-radius:12px;background:#c9a227;color:#0b2a1f;font:inherit;font-size:15px;font-weight:900;cursor:pointer;transition:filter 60ms,transform 60ms}",
    ".mki-redeem button:hover{filter:brightness(1.07)}.mki-redeem button:active{transform:translateY(1px)}",
    ".mki-hint{font-size:13px;color:#cfe0d4;margin:8px 0 0;line-height:1.6}",
    ".mki-msg{font-size:14.5px;font-weight:800;margin:10px 0 0;line-height:1.6;color:#f0d48a}",
    ".mki-msg.ok{color:#9fe8b4}.mki-done{margin-top:18px;padding:13px 16px;border-radius:14px;background:rgba(159,232,180,.14);border:1px solid rgba(159,232,180,.4);color:#c9f2d4;font-weight:800;font-size:15px}",
    ".mki-scrim{position:fixed;inset:0;z-index:90;background:rgba(5,18,12,.55);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);opacity:0;pointer-events:none;transition:opacity 60ms}",
    ".mki-scrim.on{opacity:1;pointer-events:auto}",
    ".mki-sheet{padding:0;margin:0;position:fixed;left:50%;bottom:0;z-index:91;width:min(560px,100%);max-height:94dvh;overflow:auto;transform:translate(-50%,105%);transition:transform .42s cubic-bezier(.32,.72,.24,1);background:linear-gradient(180deg,#14382a,#0b2a1f);color:#f7efdb;border-radius:28px 28px 0 0;border-top:2px solid #c9a227;box-shadow:0 -24px 60px rgba(0,0,0,.45);font-family:-apple-system,'PingFang TC','Noto Sans TC','Noto Sans SC',sans-serif}",
    ".mki-sheet.on{transform:translate(-50%,0)}",
    ".mki-in{padding:6px 22px calc(26px + env(safe-area-inset-bottom,0px))}",
    ".mki-handle{width:44px;height:5px;border-radius:99px;background:rgba(247,239,219,.35);margin:4px auto 8px}",
    ".mki-head{position:relative;text-align:center;padding-top:10px}.mki-head h2{margin:0;font-size:21px;font-weight:900;letter-spacing:.04em;color:#f7efdb}",
    ".mki-handle,.mki-head{touch-action:none}",
    ".mki-sheet.mki-acct{padding:0;margin:0}",
    ".mki-acct .mki-in{padding-top:6px}",
    ".mki-acct .mki-handle{margin:4px auto 8px}",
    ".mki-acct .mki-head{cursor:grab}.mki-acct .mki-head:active{cursor:grabbing}",
    ".mki-acct .mki-head h2{color:#f0d48a;font-size:18px;line-height:1.3;letter-spacing:.1em}",
    ".mki-acct .mki-acct-hi{margin-top:8px}",
    ".mki-x{position:absolute;right:0;top:-6px;width:38px;height:38px;border-radius:50%;border:0;background:rgba(247,239,219,.14);color:#f7efdb;font-size:20px;cursor:pointer;line-height:1;transition:background 60ms}",
    ".mki-x:hover{background:rgba(247,239,219,.26)}",
    ".mki-hero{display:block;width:100%;height:190px;object-fit:cover;object-position:center 32%;border-radius:20px;margin:12px 0 0}",
    ".mki-code{display:flex;align-items:center;justify-content:center;gap:14px;width:100%;margin-top:-26px;position:relative;padding:20px 18px;border-radius:20px;border:1px solid rgba(240,212,138,.5);background:rgba(11,42,31,.92);color:#f7efdb;cursor:pointer;font:inherit;transition:background 60ms,transform 60ms}",
    ".mki-code:hover{background:rgba(20,56,42,.95)}.mki-code:active{transform:translateY(1px)}",
    ".mki-code b{font-size:34px;font-weight:900;letter-spacing:.34em;margin-right:-.34em}",
    ".mki-code svg{width:24px;height:24px;color:#f0d48a;flex:none;position:absolute;right:18px}",
    ".mki-code .fb{position:absolute;right:52px;font-size:13px;font-weight:800;color:#9fe8b4;opacity:0;transition:opacity 60ms}",
    ".mki-desc{text-align:center;color:#d8e6da;font-size:16px;line-height:1.75;margin:20px 4px 0;text-wrap:balance}",
    ".mki-earned{display:flex;align-items:center;gap:16px;margin-top:20px;padding:18px;border-radius:20px;border:1px solid rgba(240,212,138,.35);background:rgba(247,239,219,.06)}",
    ".mki-earned .coin{width:52px;height:52px;flex:none;border-radius:50%;background:radial-gradient(circle at 35% 30%,#f7e3a1,#c9a227 70%);display:flex;align-items:center;justify-content:center;color:#0b2a1f}",
    ".mki-earned .coin svg{width:28px;height:28px}",
    ".mki-earned b{font-size:19px;display:block}.mki-earned span{color:#cfe0d4;font-size:14.5px;line-height:1.55}",
    ".mki-shares-wrap{margin:24px -22px 0}",
    ".mki-shares{display:flex;justify-content:space-between;align-items:flex-start;gap:2px;padding:2px 14px}",
    ".mki-share{flex:0 0 auto;white-space:nowrap;text-decoration:none;display:flex;flex-direction:column;align-items:center;gap:6px;background:none;border:0;color:#f7efdb;font:inherit;font-size:10.5px;font-weight:700;letter-spacing:-.01em;cursor:pointer;padding:0}",
    ".mki-share .circ{width:46px;height:46px;border-radius:50%;background:rgba(247,239,219,.13);border:1px solid rgba(240,212,138,.3);display:flex;align-items:center;justify-content:center;transition:background 60ms,transform 60ms}",
    ".mki-share:hover .circ{background:rgba(240,212,138,.24)}.mki-share:active .circ{transform:translateY(1px)}",
    ".mki-share svg{width:23px;height:23px}",
    "@media(max-width:420px){.mki-share{font-size:10px}.mki-share .circ{width:42px;height:42px}.mki-share svg{width:21px;height:21px}}",
    "@media(min-width:560px){.mki-shares{justify-content:center;gap:16px;padding:2px 22px}.mki-share{font-size:11.5px}.mki-share .circ{width:52px;height:52px}.mki-share svg{width:25px;height:25px}}",
    ".mki-toast{position:fixed;left:50%;bottom:calc(26px + env(safe-area-inset-bottom,0px));z-index:95;transform:translate(-50%,8px);max-width:min(92vw,480px);padding:12px 20px;border-radius:999px;background:#f0d48a;color:#0b2a1f;font-family:-apple-system,'PingFang TC','Noto Sans TC','Noto Sans SC',sans-serif;font-size:14.5px;font-weight:800;line-height:1.5;text-align:center;box-shadow:0 14px 36px rgba(0,0,0,.4);opacity:0;pointer-events:none;transition:opacity 60ms,transform 60ms}",
    ".mki-toast.on{opacity:1;transform:translate(-50%,0)}",
    ".mki-sim{display:block;margin:22px auto 0;background:none;border:1px dashed rgba(240,212,138,.45);border-radius:999px;color:#d8c690;font:inherit;font-size:12.5px;font-weight:700;padding:7px 16px;cursor:pointer}",
    ".mki-sim:disabled{opacity:.45;cursor:default}",
    ".mki-acct-hi{color:#f7efdb;font-size:30px;font-weight:900;line-height:1.25;text-align:center;margin-top:16px;word-break:break-word}",
    ".mki-acct-email{color:#cfe0d4;font-size:13.5px;word-break:break-all;text-align:center;margin-top:2px}",
    ".mki-nameedit{display:block;margin:4px auto 0;background:none;border:0;color:#f0d48a;font:inherit;font-size:13.5px;font-weight:800;cursor:pointer;padding:6px 0;transition:opacity 60ms}",
    ".mki-nameedit:active{opacity:.7}",
    ".mki-acct-bal{text-align:center;font-size:52px;font-weight:900;line-height:1.15}.mki-acct-bal small{font-size:18px;color:#f0d48a}",
    ".mki-acct-cap{text-align:center;color:#cfe0d4;font-size:13.5px;font-weight:700;margin-top:12px}",
    ".mki-btn{display:block;width:100%;padding:16px;border:0;border-radius:16px;background:#c9a227;color:#0b2a1f;font:inherit;font-size:17px;font-weight:900;cursor:pointer;margin-top:16px;text-align:center;transition:filter 60ms,transform 60ms}",
    ".mki-btn:hover{filter:brightness(1.07)}.mki-btn:active{transform:translateY(1px)}",
    ".mki-btn.ghost{background:transparent;color:#f7efdb;border:2px solid rgba(240,212,138,.55)}",
    ".mki-desk{display:flex;align-items:center;gap:14px;margin-top:18px;padding:12px;border-radius:18px;border:1px solid rgba(240,212,138,.4);background:rgba(247,239,219,.07);color:#f7efdb;text-decoration:none;text-align:left;transition:background 60ms,transform 60ms}",
    ".mki-desk:hover{background:rgba(240,212,138,.15)}.mki-desk:active{transform:translateY(1px)}",
    ".mki-desk img{width:88px;height:58px;flex:none;object-fit:cover;border-radius:12px}",
    ".mki-desk b{display:block;font-size:17px;font-weight:900}.mki-desk small{display:block;color:#cfe0d4;font-size:13.5px;line-height:1.55;margin-top:2px}",
    ".mki-desk .chev{margin-left:auto;color:#f0d48a;font-size:22px;font-weight:900;flex:none}",
    ".mki-card{margin-top:26px;padding:24px 20px;border-radius:22px;background:linear-gradient(180deg,#14382a,#0b2a1f);color:#f7efdb;text-align:center;border:1px solid rgba(201,162,39,.55)}",
    ".mki-card .gift{width:58px;height:58px;margin:0 auto;border-radius:50%;background:rgba(240,212,138,.16);border:1px solid rgba(240,212,138,.5);display:flex;align-items:center;justify-content:center;color:#f0d48a}",
    ".mki-card .gift svg{width:30px;height:30px}",
    ".mki-card h3{margin:14px 0 6px;font-size:21px;font-weight:900;color:#f7efdb;text-wrap:balance}",
    ".mki-card p{margin:0;color:#d8e6da;font-size:15px;line-height:1.7;text-wrap:balance}",
    ".mki-card .mki-code{margin-top:18px;background:rgba(247,239,219,.1)}",
    ".mki-card .mki-btn{margin-top:14px}",
    "@media(max-width:420px){.mki-code b{font-size:29px}.mki-hero{height:160px}}",
    "@media(prefers-reduced-motion:reduce){.mki-sheet{transition:none}}"
  ].join("\n");
  var style = document.createElement("style"); style.textContent = css; document.head.appendChild(style);

  var GIFT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="8" width="17" height="4" rx="1"/><path d="M5.5 12v7.5a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1V12M12 8v12.5M12 8s-4.5.2-4.5-2.3C7.5 3.4 12 3.6 12 8zm0 0s4.5.2 4.5-2.3C16.5 3.4 12 3.6 12 8z"/></svg>';
  var COPY = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M5 15H4.5A1.5 1.5 0 0 1 3 13.5v-9A1.5 1.5 0 0 1 4.5 3h9A1.5 1.5 0 0 1 15 4.5V5"/></svg>';
  var COIN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 7v10M15 9.2c-.7-.9-1.7-1.3-3-1.3-1.8 0-3 .9-3 2.2 0 3 6.2 1.6 6.2 4.1 0 1.3-1.3 2.2-3.2 2.2-1.4 0-2.5-.5-3.2-1.5"/></svg>';
  var SHARE_IC = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 15V4m0 0L8 7.5M12 4l4 3.5"/><path d="M5 12.5v6A1.5 1.5 0 0 0 6.5 20h11A1.5 1.5 0 0 0 19 18.5v-6"/></svg>';
  var SMS_IC = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a8 8 0 0 1-8 8c-1.2 0-2.4-.3-3.4-.7L4 20.5l1.3-4A8 8 0 1 1 21 12z"/></svg>';
  var WA_IC = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.5a9.4 9.4 0 0 0-8 14.3L2.6 21.5l4.8-1.3A9.4 9.4 0 1 0 12 2.5zm0 17.1a7.7 7.7 0 0 1-3.9-1.1l-.3-.2-2.9.8.8-2.8-.2-.3A7.7 7.7 0 1 1 12 19.6zm4.2-5.7c-.2-.1-1.4-.7-1.6-.8-.2-.1-.4-.1-.5.1l-.7.9c-.1.2-.3.2-.5.1a6.3 6.3 0 0 1-3.1-2.7c-.2-.4.2-.4.6-1.2a.5.5 0 0 0 0-.5c-.1-.1-.5-1.3-.7-1.8-.2-.4-.4-.4-.5-.4h-.5c-.2 0-.4.1-.7.3-.9.9-1.1 2.2-.2 3.9a11.4 11.4 0 0 0 4.4 3.9c1.6.8 2.3.9 3.1.7.5-.1 1.4-.6 1.6-1.1.2-.6.2-1 .1-1.1l-.3-.2z"/></svg>';
  var WECHAT_IC = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M10 4C6.4 4 3.5 6.3 3.5 9.2c0 1.6.9 3 2.3 3.9L5 15.8l2.8-1.4c.7.2 1.4.3 2.2.3.5 0 1 0 1.5-.1"/><path d="M21 14.6c0-2.6-2.5-4.7-5.6-4.7s-5.6 2.1-5.6 4.7 2.5 4.7 5.6 4.7c.6 0 1.2-.1 1.7-.2l2.4 1.2-.7-2.3c1.3-.8 2.2-2 2.2-3.4z"/><path d="M7.6 8.2h.01M11.4 8.2h.01M13.6 13.9h.01M17.2 13.9h.01" stroke-width="2.4"/></svg>';
  var MSGR_IC = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 3.5c5 0 8.5 3.4 8.5 7.9 0 4.6-3.6 8.1-8.5 8.1-1 0-2-.2-2.9-.5L5 20.5l.9-3.4C4.3 15.7 3.5 13.7 3.5 11.4 3.5 6.9 7 3.5 12 3.5z"/><path d="M13.2 7.2 8.9 12.6h2.7l-.8 3.4 4.3-5.4h-2.7l.8-3.4z" fill="currentColor" stroke="none"/></svg>';
  var LINE_IC = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4.5c4.7 0 8.5 3 8.5 6.8S16.7 18 12 18c-.8 0-1.6-.1-2.3-.3L5.5 20l1-3.1C4.9 15.6 3.5 13.6 3.5 11.3 3.5 7.5 7.3 4.5 12 4.5z"/><path d="M8 9.5v3.2h2M11.5 12.7V9.5M14 12.7V9.5l2.3 3.2V9.5" stroke-width="1.6"/></svg>';
  var LINK_IC = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 1 0-6.4-6.4l-1.5 1.5"/><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 1 0 6.4 6.4l1.5-1.5"/></svg>';

  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function inviteUrl(code) { return "https://mrkscores.com/?ref=" + code; }
  function copyText(txt, fbEl) {
    function done() { if (fbEl) { fbEl.textContent = t().copied; fbEl.style.opacity = "1"; setTimeout(function () { fbEl.style.opacity = "0"; }, 1600); } }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(done, function () { fallback(); });
    else fallback();
    function fallback() {
      var ta = document.createElement("textarea"); ta.value = txt; ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); done(); } catch (e) {}
      ta.remove();
    }
  }

  function copyTextAsync(txt) {
    function fallback() {
      return new Promise(function (resolve) {
        var ta = document.createElement("textarea"); ta.value = txt;
        ta.style.position = "fixed"; ta.style.opacity = "0";
        document.body.appendChild(ta); ta.select();
        var ok = false;
        try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
        ta.remove(); resolve(!!ok);
      });
    }
    if (navigator.clipboard && navigator.clipboard.writeText)
      return navigator.clipboard.writeText(txt).then(function () { return true; }, fallback);
    return fallback();
  }
  var toastEl = null, toastTimer = null;
  function showToast(msg) {
    if (!toastEl) { toastEl = document.createElement("div"); toastEl.className = "mki-toast";
      toastEl.setAttribute("role", "status"); document.body.appendChild(toastEl); }
    toastEl.textContent = msg;
    requestAnimationFrame(function () { toastEl.classList.add("on"); });
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove("on"); }, 3400);
  }

  /* ---------- 面板內：禮物鈕＋兌換欄 ---------- */
  function redeemHTML(u) {
    var x = t();
    if (!u) return "";
    if (u.redeemed) return '<div class="mki-done">' + esc(x.redeemedDone) + "</div>";
    var left = u.createdAt + WINDOW_MS - Date.now();
    if (left <= 0) return '<p class="mki-hint" style="margin-top:18px">' + esc(x.redeemExpired) + "</p>";
    var hours = Math.max(1, Math.ceil(left / 3600000));
    return '<div class="mki-redeem"><label>' + esc(x.redeemTitle) + '</label>' +
      '<div class="row"><input data-mki-redeem-input maxlength="6" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="' + esc(x.redeemPh) + '" value="' + esc(prefill()) + '">' +
      '<button type="button" data-mki-redeem-btn>' + esc(x.redeemBtn) + "</button></div>" +
      '<p class="mki-hint">' + esc(x.redeemHint(hours)) + "</p>" +
      (redeemMsg ? '<p class="mki-msg' + (redeemMsgOk ? " ok" : "") + '">' + esc(redeemMsg) + "</p>" : "") + "</div>";
  }
  function deskCardHTML() {
    var x = t();
    return '<a class="mki-desk" data-mki-desk href="' + esc(cfg.deskHref || "../desk/") + '">' +
      '<img src="' + esc(cfg.deskImg || "../assets/kaiye-desk-full.webp") + '" alt="">' +
      "<span><b>" + esc(x.deskTitle) + "</b><small>" + esc(x.deskSub) + '</small></span><span class="chev">›</span></a>';
  }
  function panelHTML(u) {
    var x = t();
    var sub = u ? (u.remaining > 0 ? x.desc(u.remaining) : x.descFull) : x.loginSub;
    return (u ? deskCardHTML() : "") +
      '<button type="button" class="mki-gift" data-mki-open>' + GIFT +
      "<span>" + esc(x.invite) + "<small>" + esc(sub) + '</small></span><span class="chev">›</span></button>' +
      redeemHTML(u);
  }
  function cardHTML(u) {
    var x = t();
    if (!u) return '<div class="mki-card"><div class="gift">' + GIFT + "</div><h3>" + esc(x.cardTitle) + "</h3><p>" + esc(x.cardDesc) +
      '</p><button type="button" class="mki-btn" data-mki-login>' + esc(x.loginFirst) + "</button></div>";
    return '<div class="mki-card"><div class="gift">' + GIFT + "</div><h3>" + esc(x.cardTitle) + "</h3><p>" + esc(x.cardDesc) + "</p>" +
      '<button type="button" class="mki-code" data-mki-copycode aria-label="' + esc(x.copyCode) + '"><b>' + esc(u.code) + '</b><span class="fb"></span>' + COPY + "</button>" +
      '<button type="button" class="mki-btn" data-mki-open>' + esc(x.cardBtn) + "</button></div>";
  }
  function bindScope(root) {
    root.querySelectorAll("[data-mki-desk]").forEach(function (b) { b.addEventListener("click", function (e) {
      try { sessionStorage.setItem("mrk-keep-score", "1"); } catch (err) {}
      if (cfg.onDesk) { e.preventDefault(); cfg.onDesk(); }
    }); });
    root.querySelectorAll("[data-mki-open]").forEach(function (b) { b.addEventListener("click", openInvite); });
    root.querySelectorAll("[data-mki-login]").forEach(function (b) { b.addEventListener("click", goLogin); });
    root.querySelectorAll("[data-mki-copycode]").forEach(function (b) {
      b.addEventListener("click", function () { var u = vm(); if (u) copyText(u.code, b.querySelector(".fb")); });
    });
    root.querySelectorAll("[data-mki-redeem-input]").forEach(function (inp) {
      inp.addEventListener("input", function () { typedCode = inp.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6); inp.value = typedCode; });
      inp.addEventListener("keydown", function (e) { if (e.key === "Enter") doRedeem(); });
    });
    root.querySelectorAll("[data-mki-redeem-btn]").forEach(function (b) { b.addEventListener("click", doRedeem); });
  }
  function renderAll() {
    var u = vm();
    document.querySelectorAll("[data-invite-panel]").forEach(function (el) { el.innerHTML = panelHTML(u); bindScope(el); });
    document.querySelectorAll("[data-invite-card]").forEach(function (el) { el.innerHTML = cardHTML(u); bindScope(el); });
    if (sheet && sheet.classList.contains("on")) renderSheet();
    if (acctSheet && acctSheet.classList.contains("on")) renderAcctSheet();
  }

  /* ---------- 兌換 ---------- */
  function fail(msg) { redeemMsg = msg; redeemMsgOk = false; renderAll(); }
  function doRedeem() {
    var x = t(), u = vm();
    if (!u) { goLogin(); return; }
    var code = (typedCode || prefill() || "").toUpperCase().trim();
    if (!CODE_RE.test(code)) return fail(x.errFormat);
    if (code === u.code) return fail(x.errOwn);
    if (u.redeemed) return fail(x.errAlready);
    if (Date.now() > u.createdAt + WINDOW_MS) return fail(x.errExpired);
    if (!isSim()) {
      fetch("/api/auth", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + token() },
        body: JSON.stringify({ action: "redeem", code: code }) })
        .then(function (r) { return r.json(); })
        .then(function (r) {
          if (r && r.ok) {
            if (cfg.setUser && r.user) cfg.setUser(r.user);
            redeemMsg = x.redeemOk; redeemMsgOk = true; typedCode = "";
            try { localStorage.removeItem("mrk-ref-code"); } catch (e) {}
            changed();
          } else {
            var map = { bad_format: x.errFormat, own_code: x.errOwn, already_redeemed: x.errAlready,
              expired_window: x.errExpired, inviter_full: x.errFull, code_not_found: x.errNotFound };
            fail((r && map[r.error]) || x.errGeneric);
          }
        })
        .catch(function () { fail(x.errGeneric); });
      return;
    }
    var db = simDB(), me = db.users[u.email];
    var inviter = null;
    Object.keys(db.users).forEach(function (k) { var o = db.users[k]; normalizeSim(o, db); if (o.inviteCode === code) inviter = o; });
    if (inviter && inviter.email === u.email) return fail(x.errOwn);
    if (inviter && inviter.inviteCount >= MAX) return fail(x.errFull);
    if (!inviter && !cfg.simAcceptAny) return fail(x.errNotFound);
    me.points += PTS; me.redeemedInvite = true; me.redeemedCode = code;
    if (inviter) { inviter.points += PTS; inviter.inviteCount += 1; inviter.inviteEarned += PTS; }
    simSave(db);
    redeemMsg = x.redeemOk; redeemMsgOk = true; typedCode = "";
    try { localStorage.removeItem("mrk-ref-code"); } catch (e) {}
    changed();
  }

  /* ---------- 邀請 sheet ---------- */
  var scrim = null, sheet = null, acctSheet = null;
  function ensureSheets() {
    if (scrim) return;
    scrim = document.createElement("div"); scrim.className = "mki-scrim";
    sheet = document.createElement("section"); sheet.className = "mki-sheet"; sheet.setAttribute("aria-hidden", "true");
    acctSheet = document.createElement("section"); acctSheet.className = "mki-sheet mki-acct"; acctSheet.setAttribute("aria-hidden", "true");
    document.body.appendChild(scrim); document.body.appendChild(sheet); document.body.appendChild(acctSheet);
    scrim.addEventListener("click", closeSheets);
    attachSheetDrag(sheet); attachSheetDrag(acctSheet);
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeSheets(); });
  }
  function showSheet(el) {
    ensureSheets();
    [sheet, acctSheet].forEach(function (s) { if (s !== el) { s.classList.remove("on"); s.setAttribute("aria-hidden", "true"); } });
    scrim.classList.add("on"); el.classList.add("on"); el.setAttribute("aria-hidden", "false");
    document.body.style.overflow = "hidden";
  }
  function closeSheets() {
    if (!scrim) return;
    scrim.classList.remove("on");
    [sheet, acctSheet].forEach(function (s) { s.classList.remove("on"); s.setAttribute("aria-hidden", "true"); });
    document.body.style.overflow = "";
  }
  /* ---------- sheet 拖曳收起：拖小橫條/標題列往下，>90px 或快甩關閉，否則彈回 ---------- */
  var reducedMotion = function () { try { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) { return false; } };
  function attachSheetDrag(el) {
    var startY = 0, dy = 0, dragging = false, pid = null, samples = [];
    function setY(v) {
      el.style.transform = "translate(-50%," + v + "px)";
      if (scrim) scrim.style.opacity = String(Math.max(0, Math.min(1, 1 - Math.max(0, v) / 320)));
    }
    function clearInline() { el.style.transform = ""; el.style.transition = ""; if (scrim) { scrim.style.opacity = ""; scrim.style.transition = ""; } }
    el.addEventListener("pointerdown", function (e) {
      if (!el.classList.contains("on") || dragging) return;
      if (e.target.closest && e.target.closest("button,input,a,textarea,select")) return;
      if (!e.target.closest || !e.target.closest(".mki-handle,.mki-head")) return;
      dragging = true; pid = e.pointerId; startY = e.clientY; dy = 0;
      samples = [{ t: performance.now(), y: e.clientY }];
      el.style.transition = "none";
      try { el.setPointerCapture(pid); } catch (err) {}
      if (e.preventDefault) e.preventDefault();
    });
    el.addEventListener("pointermove", function (e) {
      if (!dragging || e.pointerId !== pid) return;
      var raw = e.clientY - startY;
      dy = raw >= 0 ? raw : Math.max(raw * 0.25, -14);
      samples.push({ t: performance.now(), y: e.clientY });
      while (samples.length > 2 && samples[0].t < performance.now() - 120) samples.shift();
      setY(dy);
    });
    function end(e) {
      if (!dragging || (e && e.pointerId !== undefined && e.pointerId !== pid)) return;
      dragging = false;
      var v = 0;
      if (samples.length > 1) { var a = samples[0], b = samples[samples.length - 1];
        if (b.t > a.t) v = (b.y - a.y) / (b.t - a.t); }
      var shouldClose = dy > 90 || (dy > 24 && v > 0.55);
      if (reducedMotion()) { if (shouldClose) closeSheets(); clearInline(); dy = 0; return; }
      if (shouldClose) {
        el.style.transition = "transform .26s cubic-bezier(.32,.72,.24,1)";
        el.style.transform = "translate(-50%,105%)";
        if (scrim) { scrim.style.transition = "opacity .26s"; scrim.style.opacity = "0"; }
        setTimeout(function () { closeSheets(); clearInline(); }, 270);
      } else {
        el.style.transition = "transform .2s cubic-bezier(.32,.72,.24,1)";
        el.style.transform = "translate(-50%,0)";
        if (scrim) scrim.style.opacity = "";
        setTimeout(clearInline, 210);
      }
      dy = 0;
    }
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
  }
  function renderSheet() {
    var x = t(), u = vm();
    if (!u) { closeSheets(); return; }
    var url = inviteUrl(u.code), text = x.shareText(u.code, url), enc = encodeURIComponent(text);
    sheet.innerHTML = '<div class="mki-in"><div class="mki-handle"></div>' +
      '<div class="mki-head"><h2>' + esc(x.invite) + '</h2><button type="button" class="mki-x" data-mki-close aria-label="Close">×</button></div>' +
      '<img class="mki-hero" alt="" src="' + esc(cfg.heroImg || "../assets/kaiye-singers-full.webp") + '">' +
      '<button type="button" class="mki-code" data-mki-copycode aria-label="' + esc(x.copyCode) + '"><b>' + esc(u.code) + '</b><span class="fb"></span>' + COPY + "</button>" +
      '<p class="mki-desc">' + esc(u.remaining > 0 ? x.desc(u.remaining) : x.descFull) + "</p>" +
      '<div class="mki-earned"><div class="coin">' + COIN + "</div><div><b>" + esc(x.earned(u.earned)) + "</b><span>" + esc(x.friends(u.count)) + "</span></div></div>" +
      '<div class="mki-shares-wrap"><div class="mki-shares">' +
      '<button type="button" class="mki-share" data-mki-share="native"><span class="circ">' + SHARE_IC + "</span>" + esc(x.share) + "</button>" +
      '<a class="mki-share" href="sms:?&body=' + enc + '"><span class="circ">' + SMS_IC + "</span>" + esc(x.sms) + "</a>" +
      '<button type="button" class="mki-share" data-mki-share="wechat" data-mki-href="weixin://"><span class="circ">' + WECHAT_IC + "</span>" + esc(x.wechat) + "</button>" +
      '<a class="mki-share" href="https://wa.me/?text=' + enc + '" target="_blank" rel="noopener"><span class="circ">' + WA_IC + "</span>" + esc(x.wa) + "</a>" +
      '<button type="button" class="mki-share" data-mki-share="messenger" data-mki-href="fb-messenger://share/?link=' + encodeURIComponent(url) + '"><span class="circ">' + MSGR_IC + "</span>" + esc(x.messenger) + "</button>" +
      '<a class="mki-share" href="https://line.me/R/share?text=' + enc + '" target="_blank" rel="noopener"><span class="circ">' + LINE_IC + "</span>" + esc(x.line) + "</a>" +
      '<button type="button" class="mki-share" data-mki-share="link"><span class="circ">' + LINK_IC + "</span>" + esc(x.copyLink) + "</button>" +
      "</div></div>" +
      (cfg.protoSim ? '<button type="button" class="mki-sim" data-mki-sim ' + (u.remaining <= 0 ? "disabled" : "") + ">" +
        esc(u.remaining > 0 ? x.simFriend : x.simFull) + "</button>" : "") +
      "</div>";
    bindScope(sheet);
    sheet.querySelector("[data-mki-close]").addEventListener("click", closeSheets);
    sheet.querySelectorAll("[data-mki-share]").forEach(function (b) {
      b.addEventListener("click", function () {
        var kind = b.dataset.mkiShare;
        if (kind === "link") { copyText(url, null); b.lastChild.textContent = x.copied; setTimeout(renderSheet, 1600); return; }
        if (kind === "wechat") {
          /* 微信網頁無分享 intent：先複製文案＋toast，再嘗試開微信，失敗留在原頁 */
          copyTextAsync(text).then(function (ok) {
            showToast(ok ? x.wechatToast : x.copyFail(u.code));
            try { location.href = b.dataset.mkiHref; } catch (e) {}
          });
          return;
        }
        if (kind === "messenger") {
          /* 先複製文案備援，再嘗試開 Messenger；App 沒開（頁面仍可見）就 toast 提示貼上 */
          copyTextAsync(text).then(function (ok) {
            var opened = false;
            function onVis() { if (document.hidden) opened = true; }
            document.addEventListener("visibilitychange", onVis);
            try { location.href = b.dataset.mkiHref; } catch (e) {}
            setTimeout(function () {
              document.removeEventListener("visibilitychange", onVis);
              if (!opened && !document.hidden) showToast(ok ? x.msgrToast : x.copyFail(u.code));
            }, 1200);
          });
          return;
        }
        if (navigator.share) navigator.share({ title: x.invite, text: text, url: url }).catch(function () {});
        else copyText(text, null);
      });
    });
    var sim = sheet.querySelector("[data-mki-sim]");
    if (sim) sim.addEventListener("click", function () {
      var db = simDB(), me = db.users[u.email];
      if (!me || me.inviteCount >= MAX) return;
      me.inviteCount += 1; me.inviteEarned += PTS; me.points += PTS; simSave(db);
      changed();
    });
  }
  function openInvite() {
    var u = vm();
    if (!u) { goLogin(); return; }
    ensureSheets(); renderSheet(); showSheet(sheet);
  }

  var nameEditing = false, nameMsg = "";
  function nameRowHTML(u, x) {
    return '<div class="mki-redeem"><label>' + esc(x.nameLabel) + '</label><div class="row">' +
      '<input data-mki-name-input maxlength="30" autocomplete="name" placeholder="' + esc(x.namePh) + '" value="' + esc(u.name || "") + '" style="letter-spacing:0;text-transform:none">' +
      '<button type="button" data-mki-name-save>' + esc(x.nameSave) + "</button></div>" +
      (nameMsg ? '<p class="mki-msg">' + esc(nameMsg) + "</p>" : "") + "</div>";
  }
  function doSaveName(root) {
    var x = t(), u = vm(); if (!u) { goLogin(); return; }
    var inp = root.querySelector("[data-mki-name-input]");
    var name = inp ? inp.value.trim() : "";
    if (!name || [...name].length > 30) { nameMsg = x.nameNeed; renderAcctSheet(); return; }
    function done() { nameEditing = false; nameMsg = "";
      try { localStorage.setItem("mrk-last-name", name); } catch (e) {} changed(); }
    if (!isSim()) {
      fetch("/api/auth", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + token() },
        body: JSON.stringify({ action: "update-name", name: name }) })
        .then(function (r) { return r.json(); })
        .then(function (r) { if (r && r.ok) { if (cfg.setUser && r.user) cfg.setUser(r.user); done(); }
          else { nameMsg = x.nameNeed; renderAcctSheet(); } })
        .catch(function () { nameMsg = x.nameNeed; renderAcctSheet(); });
      return;
    }
    var db = simDB(), me = db.users[u.email]; if (!me) return;
    me.name = name; simSave(db); done();
  }

  /* ---------- 帳號 sheet（points / pay 右上角帳號圖標） ---------- */
  function renderAcctSheet() {
    var x = t(), u = vm();
    if (!u) {
      acctSheet.innerHTML = '<div class="mki-in"><div class="mki-handle"></div>' +
        '<div class="mki-head"><h2>' + esc(x.account) + '</h2></div>' +
        '<p class="mki-desc">' + esc(x.loginSub) + '</p>' +
        '<button type="button" class="mki-btn" data-mki-login>' + esc(x.loginFirst) + "</button></div>";
    } else {
      acctSheet.innerHTML = '<div class="mki-in"><div class="mki-handle"></div>' +
        '<div class="mki-head"><h2>' + esc(x.account) + '</h2></div>' +
        '<div class="mki-acct-hi">' + esc(u.name ? x.greet(u.name) : x.helloMusician) + "</div>" +
        '<div class="mki-acct-email">' + esc(u.email) + "</div>" +
        (nameEditing ? nameRowHTML(u, x)
          : '<button type="button" class="mki-nameedit" data-mki-name-edit>' + esc(x.nameEdit) + "</button>") +
        '<div class="mki-acct-cap">' + esc(x.balance) + '</div><div class="mki-acct-bal">' + u.points + " <small>K點</small></div>" +
        '<button type="button" class="mki-btn" data-mki-buy>' + esc(x.buyK) + "</button>" +
        panelHTML(u) +
        '<button type="button" class="mki-btn ghost" data-mki-logout>' + esc(x.logout) + "</button></div>";
    }
    bindScope(acctSheet);
    var ne = acctSheet.querySelector("[data-mki-name-edit]");
    if (ne) ne.addEventListener("click", function () { nameEditing = true; nameMsg = ""; renderAcctSheet();
      var i = acctSheet.querySelector("[data-mki-name-input]"); if (i) i.focus(); });
    var ns = acctSheet.querySelector("[data-mki-name-save]");
    if (ns) ns.addEventListener("click", function () { doSaveName(acctSheet); });
    var ni = acctSheet.querySelector("[data-mki-name-input]");
    if (ni) ni.addEventListener("keydown", function (e) { if (e.key === "Enter") doSaveName(acctSheet); });
    var buy = acctSheet.querySelector("[data-mki-buy]");
    if (buy) buy.addEventListener("click", function () {
      closeSheets();
      if (cfg.onBuy) cfg.onBuy(); else location.href = cfg.buyHref || "../points/";
    });
    var lo = acctSheet.querySelector("[data-mki-logout]");
    if (lo) lo.addEventListener("click", function () {
      var tk = token();
      if (tk && tk.indexOf("sim:") !== 0) { try { fetch("/api/auth", { method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer " + tk },
        body: JSON.stringify({ action: "logout" }) }); } catch (e) {} }
      try { localStorage.removeItem("mrk-token"); } catch (e) {}
      nameEditing = false; nameMsg = "";
      if (cfg.setUser) cfg.setUser(null);
      closeSheets(); changed();
    });
  }
  function openAccount() { ensureSheets(); renderAcctSheet(); showSheet(acctSheet); }
  document.querySelectorAll("[data-invite-acct]").forEach(function (b) {
    b.addEventListener("click", function (e) { e.preventDefault(); openAccount(); });
  });

  window.MrkInvite = { open: openInvite, openAccount: openAccount, close: closeSheets, renderAll: renderAll, vm: vm };
  renderAll();
})();
