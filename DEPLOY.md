# 凱爺抄譜 / Mr. K Scores — 自架站部署說明

這包是現有網站的靜態匯出副本，加上 FormSubmit 一鍵交譜表單。註冊完 GitHub＋Cloudflare 後照下面做，約 15 分鐘上線。標的步驟需要你的帳號／信箱，助理不能代辦；標的把帳號資訊（不要給密碼）告訴助理即可代勞或陪跑。

## 檔案內容

- `index.html` — 網站本體（三語、選檔估價器、四級定價方案卡、一鍵交譜表單＋預填 email 備選）
- `assets/` — 凱爺圖片（2 張 webp）
- `DEPLOY.md` — 本說明（可留可刪，不影響網站）

## 第一步：註冊帳號

1. GitHub：https://github.com/signup — 用 mrkscores@gmail.com 或你的常用信箱註冊，驗證信點啟用。
2. Cloudflare：https://dash.cloudflare.com/sign-up — 同一信箱註冊即可，驗證信點啟用。
3. 兩個帳號都建議開兩步驟驗證（2FA），這是你的店面門鎖。

## 第二步：建 GitHub repo 並推檔案

1. GitHub 右上角「+」→ New repository，名稱建議 `mrkscores-site`，選 Public 或 Private 都可（Cloudflare 兩者都能連；Private 需授權時允許存取該 repo）。不要勾 README／.gitignore（保持空 repo）。
2. 把本資料夾內容（`index.html`、`assets/`、`DEPLOY.md`）推上去，三選一：
- repo 頁面「uploading an existing file」連結，把檔案拖進去 → Commit。
- 你登入 GitHub 後告訴助理 repo 網址，助理用瀏覽器幫你上傳。
- 本機 git：`git init && git add. && git commit -m "Mr. K Scores site" && git branch -M main && git remote add origin https://github.com/<你的帳號>/mrkscores-site.git && git push -u origin main`

## 第三步：Cloudflare Pages 連 repo 部署

1. Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git。
2. 授權 GitHub，選 `mrkscores-site` repo → Begin setup。
3. Build 設定（重要，照填）：
- Project name：`mrkscores`（決定網址 `mrkscores.pages.dev`；若被占用換一個，如 `mrkscores-site`）
- Production branch：`main`
- Framework preset：None
- Build command：**留空**（純靜態站，不需 build）
- Build output directory：`/`（根目錄；若介面不接受 `/` 就留空或填 `.`）
4. Save and Deploy。約 1 分鐘後拿到 `https://mrkscores.pages.dev`，打開確認網站正常、三語切換與估價器可用。
5. 之後改網站：改完檔案推上 GitHub，Cloudflare 自動重新部署，不用再進後台。

## 第四步：啟用 FormSubmit 一鍵交譜

表單已設定好：客人按下「一鍵交給凱爺」，樂譜 PDF（上限 25MB）＋稱呼／email／歌詞語言／標注語言／交付方案／預估工錢／附註，經 FormSubmit 寄到 mrkscores@gmail.com，客人 email 設為回覆地址（你直接按回覆就寄給客人）。

1. 網站上線後，**第一次**有人送出表單時，FormSubmit 會寄一封啟用信到 mrkscores@gmail.com，主旨類似「Activate Form」。
2. 打開那封信，點「Activate Form」按鈕。啟用前送出的表單不會送達，所以上線後先自己送一張測試表單（附一份小 PDF），收到啟用信點啟用，再送一次確認真的收到測試信＋附檔。
3. 之後每張表單都會直接寄到 mrkscores@gmail.com。FormSubmit 免費版預設有驗證碼（captcha）防垃圾信，客人送出後會看到 FormSubmit 的感謝頁；這是正常行為。
4. 注意：表單 action 目前寫的是信箱明文（`formsubmit.co/mrkscores@gmail.com`）。啟用後 FormSubmit 會給一組隨機字串的專屬 endpoint，換上它可避免信箱被爬蟲掃到——把啟用信裡的 endpoint 貼給助理，助理改 `index.html` 推上 GitHub 即可。

## 第五步（之後）：綁自己的網域 mrkscores.com

1. 在 Cloudflare Registrar（Dashboard → Domain Registration）或任何註冊商買 `mrkscores.com`（約 US$10／年）。在 Cloudflare 買最省事，DNS 自動接好。
2. Pages 專案 → Custom domains → Set up a custom domain → 輸入 `mrkscores.com`（再加一個 `www.mrkscores.com`），照畫面確認，SSL 憑證自動核發，幾分鐘生效。
3. 若網域在別家買：把該網域的 nameserver 改成 Cloudflare 給的兩組，或照 Pages 畫面指示加 CNAME 紀錄。
4. 綁好後舊的 `mrkscores.pages.dev` 仍可開，宣傳一律用 `mrkscores.com`。

## 誰做什麼（一覽）

| 步驟 | 你親手 | 交給助理 |
| --- | --- | --- |
| 註冊 GitHub／Cloudflare、開 2FA | ✅ | |
| 建 repo、上傳檔案 | 登入後可陪跑 | ✅ 可代操作 |
| Cloudflare Pages 連 repo、build 設定 | 登入授權那一下 | ✅ 可陪跑 |
| FormSubmit 啟用信 | ✅ 點啟用（在你的信箱） | |
| 換 FormSubmit 專屬 endpoint | | ✅ |
| 買網域、付款 | ✅ | |
| 綁網域、之後改網站內容 | | ✅ |

## 備註

- 現有 Muse 公開連結在自架站上線前照常運作，不受影響；上線後宣傳改用新網址即可。
- 客人 PDF 超過 25MB 時，表單會擋下並引導改用預填 email 寄到 mrkscores@gmail.com，不會默默失敗。
- 選檔估價只在客人瀏覽器本機數頁數，按下送出時 PDF 才隨表單寄出——網站文案已這樣寫明。

## 自建表單後端（2026-12-20，取代 FormSubmit 限流）

- `functions/api/submit.js`：Cloudflare Pages Function，表單 POST /api/submit，經 Resend API 寄到 mrkscores@gmail.com（PDF 附件 ≤25MB、reply-to 客人信箱、honeypot 防濫用）。
- 部署前必做：Cloudflare Dashboard → Workers & Pages → mrkscores → Settings → Variables and secrets → 新增 Production 變數 `RESEND_API_KEY`（Resend 後台 API Keys 建立，Sending access 即可），存檔後重新部署才生效。
- 未驗證自有網域前寄件人用 onboarding@resend.dev，只能寄到 Resend 帳號本人信箱（mrkscores@gmail.com 正好符合）；之後驗證網域可設 `RESEND_FROM` 換自有寄件人。
- Resend 免費額度：每月 3,000 封、每天 100 封。
