// http→https 強制リダイレクト＋制度データAPI＋静的アセット配信
// 注: wrangler dev では custom_domain 設定により request.url が本番ドメインの
// http:// に見えるため、.dev.vars の DEV フラグでリダイレクトを抑止する
import PREFS from './prefs.json' with { type: 'json' };

const PREFS_BODY = JSON.stringify(PREFS);
const CANONICAL_HOST = 'clababy.com';
// 旧ドメイン。SEO評価の引き継ぎのため301で新ドメインへ転送する（ルートは残し続けること）
const LEGACY_HOSTS = ['kosodate.pint-home.com'];
const ALLOWED_ORIGINS = ['https://clababy.com'];
const STANDARD_METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];

// AI学習・スクレイピング用クローラーはUAレベルでブロック（robots.txtは助言に過ぎないため強制する）。
// AI検索・回答で出典として紹介してもらうための検索用ボットは通す（集客経路）:
//   OAI-SearchBot / ChatGPT-User（ChatGPT検索）、Claude-SearchBot / Claude-User（Claude）、
//   PerplexityBot / Perplexity-User、DuckAssistBot、MistralAI-User、YouBot、meta-externalfetcher
// 学習用（GPTBot・ClaudeBot等）と、用途が学習と分けられていないもの（Amazonbot等）は拒否を続ける。
// Google-Extended / Applebot-Extended はUAを持たないrobots.txt専用トークンなのでここには含めない。
// 注意: Claude-SearchBot は "ClaudeBot" に一致しないこと（正規表現を広げるときは要確認）。
const AI_BOT_UA = /GPTBot|ClaudeBot|Claude-Web|anthropic-ai|CCBot|Bytespider|meta-externalagent|FacebookBot|Diffbot|omgili|cohere-ai|AI2Bot|ImagesiftBot|Timpibot|PanguBot|SemrushBot-OCOB|Amazonbot|Google-CloudVertexBot|FirecrawlAgent|TikTokSpider|Webzio-Extended|img2dataset|VelenPublicWebCrawler|SBIntuitionsBot|NovaAct|ProRataInc/i;

// クラウド/データセンター由来のASN。ここからのアクセスはGA4の計測だけ止める（アクセス自体は通す）。
// 実ユーザーがVPN経由で来る場合も同じASNになるため、403にすると正規の閲覧を巻き込む。
// 目的は遮断ではなく、ボットが計測に混じって判断材料を歪めるのを防ぐこと。
const DATACENTER_ASN = new Set([
  16509, 14618,   // Amazon AWS（Ashburn / Boardman）
  15169, 396982,  // Google / Google Cloud（Council Bluffs）
  8075, 8068,     // Microsoft Azure
  14061,          // DigitalOcean
  16276,          // OVH
  24940,          // Hetzner
  20473,          // Vultr（Choopa）
  63949,          // Akamai（Linode）
  13335,          // Cloudflare
  45102,          // Alibaba Cloud
  132203,         // Tencent
  9009,           // M247
  51167,          // Contabo
  47583,          // Hostinger
  212238,         // Datacamp
]);

// request.cf.asn はCloudflare上でのみ設定される（wrangler dev・テストではundefined＝計測する）
export function isDatacenter(request) {
  const asn = request.cf?.asn;
  return typeof asn === 'number' && DATACENTER_ASN.has(asn);
}

// サイト内からのfetchのみ許可する簡易チェック。
// Sec-Fetch-Site（モダンブラウザ）を優先し、なければReferer/Originで判定。
// ヘッダ偽装での取得は防げないが、HTML保存・別サイトからの直接埋め込みを弾く。
function isSameSiteRequest(request, isLocal) {
  if (isLocal) return true;
  const sfs = request.headers.get('sec-fetch-site');
  if (sfs) return sfs === 'same-origin';
  const ref = request.headers.get('referer') || request.headers.get('origin') || '';
  return ALLOWED_ORIGINS.some(o => ref === o || ref.startsWith(o + '/'));
}

async function handleRequest(request, env) {
  const url = new URL(request.url);
  const isLocal = env.DEV === 'true' || url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (AI_BOT_UA.test(request.headers.get('user-agent') || '')) {
    return new Response('Forbidden', { status: 403 });
  }
  if (url.protocol === 'http:' && !isLocal) {
    url.protocol = 'https:';
    return Response.redirect(url.toString(), 301);
  }
  // 旧ドメインは全パス維持で新ドメインへ301（kosodate.pint-home.com/setagaya-ku/ → clababy.com/setagaya-ku/）
  if (LEGACY_HOSTS.includes(url.hostname)) {
    url.hostname = CANONICAL_HOST;
    return Response.redirect(url.toString(), 301);
  }
  if (url.pathname === '/api/prefs') {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method Not Allowed', {
        status: 405,
        headers: {
          'allow': 'GET, HEAD',
          'cache-control': 'no-store',
        },
      });
    }
    if (!isSameSiteRequest(request, isLocal)) {
      return new Response('Forbidden', { status: 403 });
    }
    return new Response(request.method === 'HEAD' ? null : PREFS_BODY, {
      headers: {
        'content-type': 'application/json; charset=utf-8',
        // ブラウザには1時間キャッシュさせ、共有キャッシュ（CDN等）には載せない
        'cache-control': 'private, max-age=3600',
        'x-robots-tag': 'noindex',
        'cross-origin-resource-policy': 'same-origin',
      },
    });
  }
  const res = await env.ASSETS.fetch(request);
  // データセンター由来のHTMLは実行可能なスクリプトを追加せず、計測抑止用の属性だけを付与する
  if (!isDatacenter(request)) return res;
  if (!/text\/html/i.test(res.headers.get('content-type') || '')) return res;
  return new HTMLRewriter()
    .on('html', {
      element(el) { el.setAttribute('data-no-track', 'true'); },
    })
    .transform(res);
}

export default {
  async fetch(request, env) {
    try {
      return await handleRequest(request, env);
    } catch {
      const method = STANDARD_METHODS.includes(request.method) ? request.method : 'OTHER';
      console.error(JSON.stringify({
        event: 'worker_unhandled_error',
        method,
      }));
      return new Response('Internal Server Error', {
        status: 500,
        headers: {
          'content-type': 'text/plain; charset=utf-8',
          'cache-control': 'no-store',
        },
      });
    }
  },
};
