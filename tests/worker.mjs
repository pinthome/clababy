// Workerテスト: fetchハンドラを直接実行し、リダイレクトとAssets委譲を検証
import worker, { isDatacenter } from '../src/worker.js';

// HTMLRewriterはWorkers専用グローバル。Node実行では属性付与を再現する。
// worker.js は fetch 内でしか参照しないので、import後に生やせば間に合う
globalThis.HTMLRewriter = class {
  constructor() { this.handlers = []; }
  on(sel, handler) { this.handlers.push({ sel, handler }); return this; }
  transform(res) {
    res.transformedBy = this.handlers.map(({ sel }) => sel);
    res.rewrittenAttributes = {};
    for (const { handler } of this.handlers) {
      handler.element?.({
        setAttribute: (name, value) => { res.rewrittenAttributes[name] = value; },
        prepend: () => { throw new Error('インラインスクリプトを注入しないでください'); },
      });
    }
    return res;
  }
};

let failed = 0;
const assert = (cond, msg) => {
  if (cond) { console.log('ok:', msg); }
  else { console.error('FAIL:', msg); failed = 1; }
};

const makeEnv = dev => {
  const calls = [];
  const env = {
    ASSETS: { fetch: req => { calls.push(req.url); return Promise.resolve(new Response('asset-body')); } },
  };
  if (dev !== undefined) env.DEV = dev;
  return { env, calls };
};

// 本番: httpはhttpsへ301（パス・クエリを維持）し、Assetsには委譲しない
{
  const { env, calls } = makeEnv();
  const res = await worker.fetch(new Request('http://clababy.com/foo?a=1'), env);
  assert(res.status === 301, `本番http: 301リダイレクト（実際: ${res.status}）`);
  assert(res.headers.get('location') === 'https://clababy.com/foo?a=1', `本番http: Locationがhttps＋パス維持（実際: ${res.headers.get('location')}）`);
  assert(calls.length === 0, '本番http: Assetsに委譲しない');
}

// 本番: httpsはそのままAssetsに委譲する
{
  const { env, calls } = makeEnv();
  const res = await worker.fetch(new Request('https://clababy.com/'), env);
  assert(res.status === 200 && await res.text() === 'asset-body', '本番https: Assetsのレスポンスを返す');
  assert(calls.length === 1, '本番https: Assetsに1回委譲する');
}

// wrangler dev: request.urlが本番ドメインのhttpに見えてもDEVフラグでリダイレクトしない（無限リダイレクト再発防止）
{
  const { env, calls } = makeEnv('true');
  const res = await worker.fetch(new Request('http://clababy.com/'), env);
  assert(res.status === 200 && calls.length === 1, 'DEV時: httpでもリダイレクトせずAssetsに委譲する');
}

// DEVは文字列 "true" だけを有効とし、"false"やboolean trueで本番振る舞いを変えない
for (const dev of ['false', true, false, '1']) {
  const { env, calls } = makeEnv(dev);
  const res = await worker.fetch(new Request('http://clababy.com/'), env);
  assert(res.status === 301 && calls.length === 0, `DEV=${JSON.stringify(dev)}: httpをhttpsへリダイレクトする`);
}

// localhost/127.0.0.1のhttpはDEVフラグなしでもリダイレクトしない
for (const host of ['localhost:8787', '127.0.0.1:8787']) {
  const { env, calls } = makeEnv();
  const res = await worker.fetch(new Request(`http://${host}/`), env);
  assert(res.status === 200 && calls.length === 1, `${host}: httpでもリダイレクトしない`);
}

// ---- 旧ドメイン（kosodate.pint-home.com）→ 新ドメインへの301 ----
{
  const { env, calls } = makeEnv();
  const res = await worker.fetch(new Request('https://kosodate.pint-home.com/'), env);
  assert(res.status === 301 && res.headers.get('location') === 'https://clababy.com/' && calls.length === 0, '旧ドメイン: トップを301転送');
}
{
  const { env, calls } = makeEnv();
  const res = await worker.fetch(new Request('https://kosodate.pint-home.com/setagaya-ku/?utm_source=ig'), env);
  assert(res.status === 301 && res.headers.get('location') === 'https://clababy.com/setagaya-ku/?utm_source=ig' && calls.length === 0, '旧ドメイン: パス・クエリ維持で301転送');
}
{
  const { env } = makeEnv();
  const res = await worker.fetch(new Request('http://kosodate.pint-home.com/foo'), env);
  assert(res.status === 301 && res.headers.get('location') === 'https://kosodate.pint-home.com/foo', '旧ドメインhttp: まずhttps化（次のリクエストで新ドメインへ）');
}

// ---- AIクローラーのUAブロック ----
for (const ua of ['GPTBot/1.0 (+https://openai.com/gptbot)', 'Mozilla/5.0 AppleWebKit compatible; ClaudeBot/1.0', 'CCBot/2.0', 'Bytespider', 'Amazonbot/0.1']) {
  const { env, calls } = makeEnv();
  const res = await worker.fetch(new Request('https://clababy.com/', { headers: { 'user-agent': ua } }), env);
  assert(res.status === 403 && calls.length === 0, `AIボット拒否: ${ua.split('/')[0]} は403`);
}
// 通常ブラウザ・検索エンジン・AI検索用ボットは通す
for (const ua of ['Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15', 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)', 'Mozilla/5.0 (compatible; bingbot/2.0)',
  'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot)', 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot',
  'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-SearchBot/1.0; +Claude-SearchBot@anthropic.com)', 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-User/1.0; +Claude-User@anthropic.com)',
  'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)', 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Perplexity-User/1.0; +https://perplexity.ai/perplexity-user)']) {
  const { env, calls } = makeEnv();
  const res = await worker.fetch(new Request('https://clababy.com/', { headers: { 'user-agent': ua } }), env);
  assert(res.status === 200 && calls.length === 1, `通常UA許可: ${ua.slice(0, 40)}...`);
}

// ---- データセンター由来アクセスの計測抑止（GA4のボット汚染対策） ----
// Assetsがtext/htmlを返す版（本番のHTML配信を模す）
const makeHtmlEnv = () => ({
  ASSETS: { fetch: () => Promise.resolve(new Response('<html><head></head></html>', { headers: { 'content-type': 'text/html; charset=utf-8' } })) },
});
// 本番では request.cf をCloudflareランタイムが付ける。Nodeのnew Requestはinitから引き継がないため後付けする
const withAsn = (url, asn) => Object.assign(new Request(url), { cf: { asn } });

// ASN判定: クラウド事業者はtrue、一般ISPとcf無し（dev/テスト）はfalse
for (const [asn, want, label] of [[16509, true, 'AWS'], [15169, true, 'Google Cloud'], [24940, true, 'Hetzner'], [2516, false, 'KDDI'], [4713, false, 'NTT OCN'], [17676, false, 'SoftBank']]) {
  assert(isDatacenter(withAsn('https://clababy.com/', asn)) === want, `ASN判定: ${label}(${asn}) は ${want}`);
}
assert(isDatacenter(new Request('https://clababy.com/')) === false, 'ASN判定: cf無し（wrangler dev・テスト）は計測する');

// データセンター＋HTML → インラインscriptではなくhtml属性を付与する
{
  const res = await worker.fetch(withAsn('https://clababy.com/', 16509), makeHtmlEnv());
  assert(res.transformedBy?.includes('html'), 'データセンター＋HTML: html要素を変換');
  assert(res.rewrittenAttributes?.['data-no-track'] === 'true', 'データセンター＋HTML: data-no-track属性を付与');
}
// 通常ISP＋HTML → 変換せずそのまま返す（実ユーザーは計測する）
{
  const res = await worker.fetch(withAsn('https://clababy.com/', 2516), makeHtmlEnv());
  assert(res.transformedBy === undefined, '通常ISP＋HTML: 変換せずそのまま返す');
}
// データセンターでもHTML以外（画像・JS等）は変換しない
{
  const { env } = makeEnv(); // asset-body は text/plain
  const res = await worker.fetch(withAsn('https://clababy.com/img/logo.png', 16509), env);
  assert(res.transformedBy === undefined, 'データセンター＋非HTML: 変換しない');
}
// UAブロック対象のボットはASN判定より前に403（計測抑止以前に配信しない）
{
  const { env, calls } = makeEnv();
  const req = Object.assign(new Request('https://clababy.com/', { headers: { 'user-agent': 'Amazonbot/0.1' } }), { cf: { asn: 16509 } });
  const res = await worker.fetch(req, env);
  assert(res.status === 403 && calls.length === 0, 'Amazonbot: ASN判定に到達せず403');
}

// ---- /api/prefs: 同一オリジンのfetchのみ許可 ----
const API = 'https://clababy.com/api/prefs';

// Sec-Fetch-Site: same-origin → 200＋212自治体のJSON
{
  const { env, calls } = makeEnv();
  const res = await worker.fetch(new Request(API, { headers: { 'sec-fetch-site': 'same-origin' } }), env);
  assert(res.status === 200, `API: same-originで200（実際: ${res.status}）`);
  const prefs = await res.json();
  const total = Object.values(prefs).reduce((s, c) => s + c.munis.length, 0);
  assert(total === 212, `API: 212自治体を返す（実際: ${total}）`);
  assert(res.headers.get('cache-control') === 'private, max-age=3600', 'API: 共有キャッシュに載らないcache-control');
  assert(res.headers.get('cross-origin-resource-policy') === 'same-origin', 'API: CORPヘッダーで他サイト埋め込みを禁止');
  assert(calls.length === 0, 'API: Assetsに委譲しない');
}

// HEADはGETと同じヘッダーを返し、ボディは返さない
{
  const { env, calls } = makeEnv();
  const res = await worker.fetch(new Request(API, { method: 'HEAD', headers: { 'sec-fetch-site': 'same-origin' } }), env);
  assert(res.status === 200 && await res.text() === '', 'API: HEADは200＋空ボディ');
  assert(res.headers.get('content-type') === 'application/json; charset=utf-8', 'API: HEADはJSONのcontent-typeを返す');
  assert(calls.length === 0, 'API: HEADはAssetsに委譲しない');
}

// GET/HEAD以外は同一オリジンでも405＋Allowを返す
for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
  const { env, calls } = makeEnv();
  const res = await worker.fetch(new Request(API, { method, headers: { 'sec-fetch-site': 'same-origin' } }), env);
  assert(res.status === 405, `API: ${method}は405`);
  assert(res.headers.get('allow') === 'GET, HEAD', `API: ${method}はAllow: GET, HEADを返す`);
  assert(calls.length === 0, `API: ${method}はAssetsに委譲しない`);
}

// Sec-Fetch-Siteなし＋自サイトReferer → 200（旧ブラウザ向けフォールバック）
{
  const { env } = makeEnv();
  const res = await worker.fetch(new Request(API, { headers: { referer: 'https://clababy.com/' } }), env);
  assert(res.status === 200, `API: 自サイトRefererで200（実際: ${res.status}）`);
}

// ヘッダなし（curl等の直接アクセス） → 403
{
  const { env } = makeEnv();
  const res = await worker.fetch(new Request(API), env);
  assert(res.status === 403, `API: ヘッダなしは403（実際: ${res.status}）`);
}

// クロスサイト（他サイトからの埋め込み・直リンク） → 403
{
  const { env } = makeEnv();
  const res = await worker.fetch(new Request(API, { headers: { 'sec-fetch-site': 'cross-site', referer: 'https://evil.example.com/' } }), env);
  assert(res.status === 403, `API: クロスサイトは403（実際: ${res.status}）`);
}

// Refererの前方一致偽装（clababy.com.evil.com） → 403
{
  const { env } = makeEnv();
  const res = await worker.fetch(new Request(API, { headers: { referer: 'https://clababy.com.evil.example.com/' } }), env);
  assert(res.status === 403, `API: 類似ドメインRefererは403（実際: ${res.status}）`);
}

// DEV時はチェックなしで200（wrangler devでの動作確認用）
{
  const { env } = makeEnv('true');
  const res = await worker.fetch(new Request('http://localhost:8787/api/prefs'), env);
  assert(res.status === 200, `API: DEV時はRefererなしでも200（実際: ${res.status}）`);
}

// 未処理例外は汎用500に変換し、URL・クエリ・例外文言はログに含めない
{
  const logs = [];
  const originalError = console.error;
  console.error = value => logs.push(String(value));
  try {
    const env = { ASSETS: { fetch: () => Promise.reject(new Error('SECRET_SHOULD_NOT_LEAK')) } };
    const res = await worker.fetch(new Request('https://clababy.com/private-path?token=SECRET_QUERY'), env);
    assert(res.status === 500 && await res.text() === 'Internal Server Error', '未処理例外: 汎用500レスポンスを返す');
    assert(res.headers.get('cache-control') === 'no-store', '未処理例外: 500をキャッシュしない');
    assert(logs.length === 1, '未処理例外: 構造化ログを1件出力');
    const log = JSON.parse(logs[0]);
    assert(log.event === 'worker_unhandled_error' && log.method === 'GET', '未処理例外: 構造化ログに安全な固定項目を出力');
    assert(!logs[0].includes('SECRET') && !logs[0].includes('private-path'), '未処理例外: ログに例外文言・URLを含めない');
  } finally {
    console.error = originalError;
  }
}

process.exit(failed);
