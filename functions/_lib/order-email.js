// 訂單完成通知信：凱爺抄好、狀態改 completed 的當下主動寄給客人，
// 信中附「我的訂單」直達連結（?order=<id>，落地該單置頂高亮，一鍵下載）。
// 語言跟訂單標注語言走（客人選什麼語言抄，就用什麼語言通知），未知語言用英文。
import { cardEmail } from './email-card.js';

const T = {
  tc: { subject: n => `凱爺抄譜｜《${n}》抄好了，快打開唱！`,
    hello: name => name ? `${name}，你好：` : '你好：',
    body: n => `你的《${n}》已經抄好了，歌詞翻譯和術語都寫在樂句上方。點下面按鈕到「我的訂單」，登入同一個帳號就能一鍵下載成品。`,
    ipa: '紫色 IPA 音標也抄好了，逐音節緊貼在歌詞正下方。',
    btn: '到我的訂單下載成品',
    note: '如果按鈕打不開，複製這個連結到瀏覽器：',
    sign: '凱爺抄譜 Mr. K Scores' },
  sc: { subject: n => `凯爷抄谱｜《${n}》抄好了，快打开唱！`,
    hello: name => name ? `${name}，你好：` : '你好：',
    body: n => `你的《${n}》已经抄好了，歌词翻译和术语都写在乐句上方。点下面按钮到「我的订单」，登录同一个账号就能一键下载成品。`,
    ipa: '紫色 IPA 音标也抄好了，逐音节紧贴在歌词正下方。',
    btn: '到我的订单下载成品',
    note: '如果按钮打不开，复制这个链接到浏览器：',
    sign: '凯爷抄谱 Mr. K Scores' },
  en: { subject: n => `Mr. K Scores — “${n}” is ready, open it and sing!`,
    hello: name => name ? `Hello ${name},` : 'Hello,',
    body: n => `Your “${n}” is finished — the lyric translation and musical markings are written right above every phrase. Tap the button to open My Orders, sign in with the same account, and download your finished score.`,
    ipa: 'The purple IPA is in there too, tucked right under every syllable.',
    btn: 'Download from My Orders',
    note: 'Button not working? Paste this link into your browser:',
    sign: 'Mr. K Scores' },
  ja: { subject: n => `Mr. K Scores｜「${n}」が完成しました、開いて歌いましょう！`,
    hello: name => name ? `${name} さん、こんにちは：` : 'こんにちは：',
    body: n => `「${n}」が完成しました。歌詞の翻訳と音楽用語がフレーズの上に書かれています。下のボタンから「マイ注文」を開き、同じアカウントでログインしてワンタップでダウンロードしてください。`,
    ipa: '紫のIPA発音も、各音節のすぐ下に書かれています。',
    btn: 'マイ注文からダウンロード',
    note: 'ボタンが開かない場合は、このリンクをブラウザに貼り付けてください：',
    sign: 'Mr. K Scores' },
  ko: { subject: n => `Mr. K Scores｜「${n}」 완성됐어요, 열고 노래하세요!`,
    hello: name => name ? `${name}님, 안녕하세요:` : '안녕하세요:',
    body: n => `「${n}」 악보가 완성됐습니다. 가사 번역과 음악 용어가 프레이즈 위에 적혀 있어요. 아래 버튼으로 「내 주문」을 열고 같은 계정으로 로그인해 한 번의 탭으로 다운로드하세요.`,
    ipa: '보라색 IPA 발음도 음절 바로 아래에 적혀 있어요.',
    btn: '내 주문에서 다운로드',
    note: '버튼이 열리지 않으면 이 링크를 브라우저에 붙여넣으세요:',
    sign: 'Mr. K Scores' },
  de: { subject: n => `Mr. K Scores — „${n}“ ist fertig, aufschlagen und singen!`,
    hello: name => name ? `Hallo ${name},` : 'Hallo,',
    body: n => `Ihre Partitur „${n}“ ist fertig — Textübersetzungen und musikalische Begriffe stehen direkt über den Phrasen. Tippen Sie auf die Schaltfläche, melden Sie sich mit demselben Konto an und laden Sie Ihre Noten mit einem Tipp herunter.`,
    ipa: 'Die violette IPA steht ebenfalls direkt unter jeder Silbe.',
    btn: 'In „Meine Bestellungen“ herunterladen',
    note: 'Falls die Schaltfläche nicht funktioniert, fügen Sie diesen Link in Ihren Browser ein:',
    sign: 'Mr. K Scores' },
  fr: { subject: n => `Mr. K Scores — « ${n} » est prêt, ouvrez et chantez !`,
    hello: name => name ? `Bonjour ${name},` : 'Bonjour,',
    body: n => `Votre partition « ${n} » est terminée : les traductions des paroles et les termes musicaux sont écrits juste au-dessus des phrases. Touchez le bouton, connectez-vous avec le même compte et téléchargez votre partition en un toucher.`,
    ipa: 'L’API en violet est aussi là, juste sous chaque syllabe.',
    btn: 'Télécharger depuis Mes commandes',
    note: 'Si le bouton ne s’ouvre pas, collez ce lien dans votre navigateur :',
    sign: 'Mr. K Scores' },
  es: { subject: n => `Mr. K Scores — «${n}» está lista, ¡ábrela y canta!`,
    hello: name => name ? `Hola, ${name}:` : 'Hola:',
    body: n => `Tu partitura «${n}» está terminada: las traducciones de la letra y los términos musicales están escritos justo encima de las frases. Toca el botón, inicia sesión con la misma cuenta y descarga tu partitura con un toque.`,
    ipa: 'El AFI en morado también está, justo debajo de cada sílaba.',
    btn: 'Descargar desde Mis pedidos',
    note: 'Si el botón no se abre, pega este enlace en tu navegador:',
    sign: 'Mr. K Scores' },
  it: { subject: n => `Mr. K Scores — «${n}» è pronta, aprila e canta!`,
    hello: name => name ? `Ciao ${name},` : 'Ciao,',
    body: n => `La tua partitura «${n}» è finita: le traduzioni del testo e i termini musicali sono scritti proprio sopra le frasi. Tocca il pulsante, accedi con lo stesso account e scarica la partitura con un tocco.`,
    ipa: 'Anche l’IPA in viola è al suo posto, proprio sotto ogni sillaba.',
    btn: 'Scarica da I miei ordini',
    note: 'Se il pulsante non si apre, incolla questo link nel browser:',
    sign: 'Mr. K Scores' },
  pt: { subject: n => `Mr. K Scores — «${n}» está pronta, abra e cante!`,
    hello: name => name ? `Olá, ${name}:` : 'Olá:',
    body: n => `A sua partitura «${n}» está terminada: as traduções da letra e os termos musicais estão escritos logo acima das frases. Toque no botão, entre com a mesma conta e baixe a partitura com um toque.`,
    ipa: 'O AFI em roxo também está lá, logo abaixo de cada sílaba.',
    btn: 'Baixar em Meus pedidos',
    note: 'Se o botão não abrir, cole este link no navegador:',
    sign: 'Mr. K Scores' },
  ru: { subject: n => `Mr. K Scores — «${n}» готова, открывайте и пойте!`,
    hello: name => name ? `Здравствуйте, ${name}!` : 'Здравствуйте!',
    body: n => `Ваша партитура «${n}» готова: переводы текста и музыкальные термины написаны прямо над фразами. Нажмите кнопку, войдите в тот же аккаунт и скачайте партитуру одним касанием.`,
    ipa: 'Фиолетовая транскрипция IPA тоже на месте — прямо под каждым слогом.',
    btn: 'Скачать в «Моих заказах»',
    note: 'Если кнопка не открывается, вставьте эту ссылку в браузер:',
    sign: 'Mr. K Scores' },
};

export function emailLang(language) {
  const s = String(language ?? '');
  if (/简|简体|zh-Hans|^sc$/i.test(s)) return 'sc';
  if (/繁|繁體|zh-Hant|^tc$/i.test(s)) return 'tc';
  if (/日本|ja/i.test(s)) return 'ja';
  if (/한국|ko/i.test(s)) return 'ko';
  if (/Deutsch|^de$/i.test(s)) return 'de';
  if (/Français|^fr$/i.test(s)) return 'fr';
  if (/Español|^es$/i.test(s)) return 'es';
  if (/Italiano|^it$/i.test(s)) return 'it';
  if (/Português|^pt$/i.test(s)) return 'pt';
  if (/Русский|^ru$/i.test(s)) return 'ru';
  if (/中文|Chinese/i.test(s)) return 'tc';
  return 'en';
}

const esc = s => String(s ?? '').replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function completionEmail(order, origin) {
  const t = T[emailLang(order.language)];
  const title = String(order.original_name || 'score').replace(/\.pdf$/i, '');
  const url = `${String(origin).replace(/\/$/, '')}/orders/?order=${encodeURIComponent(order.id)}`;
  const subject = t.subject(title);
  const short = '#MRK-' + String(order.id || '').replace(/-/g, '').slice(0, 4).toUpperCase();
  const paras = [t.hello(order.name), t.body(title), short];
  if (order.ipa && t.ipa) paras.push(t.ipa);
  const text = `${paras.join('\n\n')}\n\n${t.btn}：${url}\n\n${t.sign}`;
  const html = cardEmail({
    heading: subject,
    paragraphs: paras,
    button: { label: t.btn, url },
    note: t.note, noteUrl: url,
    sign: t.sign,
    avatarUrl: `${String(origin).replace(/\/$/, '')}/assets/kaiye-avatar.gif`,
  });
  return { subject, text, html, url };
}

// 修正版通知信：已交件訂單經系統自主修正糾錯、重新上傳覆蓋後寄給客人
// （站長 2026-12-31 明令）。語言隨訂單標注語言；繁/簡/英以外比照完成信
// 的語言表，未備文案者用英文。
const C = {
  tc: { subject: n => `凱爺抄譜｜《${n}》修正版已重新上傳`,
    hello: name => name ? `${name}，你好：` : '你好：',
    body: n => `很抱歉，你的《${n}》上一版系統有格式錯誤。經過系統自主修正糾錯後，我們已經重新上傳了一版新的檔案。請點下面按鈕到「我的訂單」，登入同一個帳號下載修正版本。`,
    btn: '到我的訂單下載修正版', note: '如果按鈕打不開，複製這個連結到瀏覽器：',
    sign: '凱爺抄譜 Mr. K Scores' },
  sc: { subject: n => `凯爷抄谱｜《${n}》修正版已重新上传`,
    hello: name => name ? `${name}，你好：` : '你好：',
    body: n => `很抱歉，你的《${n}》上一版系统有格式错误。经过系统自主修正纠错后，我们已经重新上传了一版新的文件。请点下面按钮到「我的订单」，登录同一个账号下载修正版本。`,
    btn: '到我的订单下载修正版', note: '如果按钮打不开，复制这个链接到浏览器：',
    sign: '凯爷抄谱 Mr. K Scores' },
  en: { subject: n => `Mr. K Scores — corrected version of “${n}” uploaded`,
    hello: name => name ? `Hello ${name},` : 'Hello,',
    body: n => `We're sorry — the previous version of your “${n}” had a formatting error in our system. After an automatic correction, we've uploaded a new version of the file. Tap the button to open My Orders, sign in with the same account, and download the corrected version.`,
    btn: 'Download the corrected version', note: 'Button not working? Paste this link into your browser:',
    sign: 'Mr. K Scores' },
};

export function correctionEmail(order, origin) {
  const t = C[emailLang(order.language)] || C.en;
  const title = String(order.original_name || 'score').replace(/\.pdf$/i, '');
  const url = `${String(origin).replace(/\/$/, '')}/orders/?order=${encodeURIComponent(order.id)}`;
  const subject = t.subject(title);
  const short = '#MRK-' + String(order.id || '').replace(/-/g, '').slice(0, 4).toUpperCase();
  const paras = [t.hello(order.name), t.body(title), short];
  const text = `${paras.join('\n\n')}\n\n${t.btn}：${url}\n\n${t.sign}`;
  const html = cardEmail({
    heading: subject, paragraphs: paras,
    button: { label: t.btn, url },
    note: t.note, noteUrl: url, sign: t.sign,
    avatarUrl: `${String(origin).replace(/\/$/, '')}/assets/kaiye-avatar.gif`,
  });
  return { subject, text, html, url };
}

export async function sendCorrectionEmail(env, order, origin) {
  if (!env.RESEND_API_KEY || !order?.email) return false;
  const { subject, text, html } = correctionEmail(order, origin);
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: env.RESEND_FROM || '凱爺抄譜 Mr. K Scores <hello@mrkscores.com>',
        to: [order.email], reply_to: 'hello@mrkscores.com', subject, text, html,
      }),
    });
    return res.ok;
  } catch { return false; }
}

// 寄完成通知信；失敗回 false（訂單狀態照常完成，不因寄信失敗卡住交付）。
export async function sendCompletionEmail(env, order, origin) {
  if (!env.RESEND_API_KEY || !order?.email) return false;
  const { subject, text, html } = completionEmail(order, origin);
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: env.RESEND_FROM || '凱爺抄譜 Mr. K Scores <hello@mrkscores.com>',
        to: [order.email], reply_to: 'hello@mrkscores.com', subject, text, html,
      }),
    });
    return res.ok;
  } catch { return false; }
}
