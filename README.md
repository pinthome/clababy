# クラベビー（引っ越し先の子育て支援くらべ）

1都3県212市区町村（東京都は島しょ部9町村を含む全62区市町村）の子育て支援制度を、ご家族の条件に合わせて比較できるWebアプリ。

- 公開URL: https://clababy.com/
- 妊娠〜出生・未就学・小中高のステージ別に「これから受けられる支援」を概算表示
- 自治体を最大3つえらんで比較表を作成（県またぎ可・行列固定）
- 制度内容は2026年7月〜12月に確認した各自治体公式サイト・各都県の公表資料に基づく

## 構成

| パス | 役割 |
|---|---|
| `app/index.html` | **編集するのはここ**（可読ソース。HTML/CSS/JS） |
| `src/prefs.json` | 制度データ（212自治体。HTMLには埋め込まない） |
| `src/worker.js` | Worker: https強制＋`/api/prefs`（同一オリジンチェック付き）＋静的配信 |
| `scripts/build.mjs` | `app/index.html` → `public/index.html`・`app.css`・`app.js`・`analytics.js`（ミニファイ・識別子マングル・CSP対応） |
| `public/index.html` ほか | **ビルド生成物**（gitignore済み。直接編集しない） |

制度データは `/api/prefs` から実行時に取得する。HTMLの保存・view-sourceだけではデータが手に入らず、
APIは `Sec-Fetch-Site` / `Referer` でサイト内fetchのみ許可する（ヘッダ偽装までは防げない簡易対策。
本命はフッターの著作権表記＋robots.txtのAIボット拒否＋Cloudflareダッシュボードのボット対策）。

## ローカル開発

```sh
npm ci
cp .dev.vars.example .dev.vars   # devでのhttps強制リダイレクト抑止＋APIチェック緩和（必須）
npm run dev                       # build + wrangler dev
```

`app/index.html` を変更したら再ビルドが必要（`npm run dev` を再実行 or `npm run build`）。

```sh
npm test                  # build + スモークテスト + Workerテスト
npm run check             # テスト + 依存監査 + 署名検証 + production dry-run + startup check
npm run deploy:dry-run    # production設定でデプロイ内容を検証（外部変更なし）
npm run deploy:production # productionへ本番デプロイ
```

誤操作防止のため `npm run deploy` はデプロイせず、明示的な本番コマンドを案内して終了する。

## 運用メモ（重要）

- **CSP**: 配信用JSは `public/app.js` と `public/analytics.js` へ外部化し、`public/_headers` の `script-src` で同一オリジン・Google Tag Manager・Cloudflare Web Analyticsだけを許可する。許可先を追加するときはCSPとスモークテストを同時に更新し、本番dry-run後に確認する。
- Cloudflare Web Analytics（自動計測）は `https://static.cloudflareinsights.com` を許可済み。ダッシュボード側の配信方式を変更した場合は、ブラウザのCSP違反と計測状況を確認する。
- **開発依存の脆弱性対策**: `wrangler@4.151.3 → miniflare` が使う `undici@7.29.1` の既知問題（7.30.1未満）を避けるため、`overrides` で同一メジャーの修正版 `undici@7.30.1` を固定している（2026-11時点）。miniflare側が7.30.1以降へ更新されたらoverrideを外し、`npm run check` で再確認する。
- **AIクローラー対策**: robots.txt（助言）と Worker の UA ブロック（強制・`src/worker.js` の `AI_BOT_UA`）の二段構え。**学習用は拒否・AI検索用は許可**（2026-11〜。ChatGPT検索・Claude・Perplexity等から出典として流入させるため）。新しいAIボットが現れたら用途を確認し、学習用なら両方に追記する。Google-Extended は学習とGeminiアプリの引用が同じトークンのため拒否のまま（Google検索のAI Overviewsには影響しない）。
- **GA4のボット混入対策**: UAを詐称してJSを実行するボットは `AI_BOT_UA` をすり抜け、GA4の数値を汚す（2026-07の28日間で英語ユーザー48人中25人がAWS/GCPのデータセンター都市＝Ashburn・Council Bluffs・Boardman・Amsterdam だった）。対策として `src/worker.js` の `DATACENTER_ASN` に該当する `request.cf.asn` からのHTMLアクセスには、HTMLRewriterで `<html data-no-track="true">` を付与し、`analytics.js` の初期化を止める。CSPに反するインラインscriptは注入しない。**アクセス自体は403にしないこと** — VPN経由の実ユーザーが同じASNになるため、遮断すると正規の閲覧を巻き込む。目的は遮断ではなく計測の汚染防止。
- 保育所待機児童数は都県で公表時期が異なるため基準年度が混在する（神奈川=令和8年4月1日、他は大半が令和7年4月1日）。毎年8〜9月に各都県の新年度値が出揃ったら更新する。
