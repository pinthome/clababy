// 自治体別の静的ページを public/<slug>/index.html に生成する（SEO用ランディング）。
// あわせて public/sitemap.xml を生成し、ビルド済み public/index.html のフッターに全ページへのリンクを注入する。
// データは src/prefs.json のみ。生成物は素のHTMLで、/api/prefs には依存しない。
// scripts/build.mjs（本体ビルド）の後に実行すること（npm run build が順に実行する）。
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const TRIAL = null; // ['世田谷区'] のように絞ると試作モード

const PREFS = JSON.parse(readFileSync(new URL('../src/prefs.json', import.meta.url), 'utf8'));
const ORIGIN = 'https://clababy.com';

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * prefs.json の構造と、HTMLへ出力する値の型をビルド前に検証する。
 * エラーはデータ上のパスを含めてまとめて報告する。
 */
export function validatePrefs(prefs) {
  const errors = [];
  const fail = (path, message) => errors.push(`${path}: ${message}`);
  const string = (value, path, { empty = false } = {}) => {
    if (typeof value !== 'string' || (!empty && value.trim() === '')) fail(path, `空でない文字列が必要です（実際: ${value === null ? 'null' : typeof value}）`);
  };
  const boolean = (value, path) => {
    if (typeof value !== 'boolean') fail(path, `booleanが必要です（実際: ${value === null ? 'null' : typeof value}）`);
  };
  const number = (value, path, { nullable = false, integer = false } = {}) => {
    if (nullable && value === null) return;
    if (typeof value !== 'number' || !Number.isFinite(value) || (integer && !Number.isInteger(value)) || value < 0) {
      fail(path, `0以上の有限な${integer ? '整数' : '数値'}${nullable ? 'またはnull' : ''}が必要です（実際: ${String(value)}）`);
    }
  };
  const array = (value, path) => {
    if (!Array.isArray(value)) {
      fail(path, `配列が必要です（実際: ${value === null ? 'null' : typeof value}）`);
      return false;
    }
    return true;
  };
  const httpsUrl = (value, path) => {
    string(value, path);
    if (typeof value !== 'string' || value.trim() === '') return;
    try {
      const parsed = new URL(value);
      if (parsed.protocol !== 'https:' || !parsed.hostname || parsed.username || parsed.password) {
        fail(path, '認証情報を含まないHTTPS URLが必要です');
      }
    } catch {
      fail(path, '有効なHTTPS URLが必要です');
    }
  };
  const optionalString = (object, key, path, { nullable = false } = {}) => {
    if (!Object.hasOwn(object, key)) return;
    if (nullable && object[key] === null) return;
    string(object[key], `${path}.${key}`, { empty: true });
  };

  if (!isObject(prefs)) {
    throw new Error('prefs.json の検証に失敗しました:\nprefs: オブジェクトが必要です');
  }

  let municipalityCount = 0;
  let referenceCount = 0;
  for (const [prefecture, config] of Object.entries(prefs)) {
    const prefPath = `prefs.${prefecture}`;
    string(prefecture, 'prefsの都県名');
    if (!isObject(config)) {
      fail(prefPath, 'オブジェクトが必要です');
      continue;
    }
    string(config.prefServices, `${prefPath}.prefServices`, { empty: true });
    boolean(config.hasAreas, `${prefPath}.hasAreas`);
    boolean(config.hasMenu, `${prefPath}.hasMenu`);
    if (!isObject(config.asof)) fail(`${prefPath}.asof`, 'オブジェクトが必要です');
    else {
      string(config.asof.hoiku, `${prefPath}.asof.hoiku`);
      string(config.asof.gakudo, `${prefPath}.asof.gakudo`);
    }
    if (Object.hasOwn(config, 'areas') && array(config.areas, `${prefPath}.areas`)) {
      config.areas.forEach((value, index) => string(value, `${prefPath}.areas[${index}]`));
    }
    optionalString(config, 'gakudoNullLabel', prefPath);
    if (array(config.prefItems, `${prefPath}.prefItems`)) {
      config.prefItems.forEach((item, index) => {
        const itemPath = `${prefPath}.prefItems[${index}]`;
        if (!array(item, itemPath)) return;
        if (item.length !== 2) fail(itemPath, '要素数2の配列が必要です');
        string(item[0], `${itemPath}[0]`);
        if (item[1] !== null) string(item[1], `${itemPath}[1]`);
      });
    }
    if (!array(config.munis, `${prefPath}.munis`)) continue;

    config.munis.forEach((municipality, index) => {
      municipalityCount++;
      const path = `${prefPath}.munis[${index}]`;
      if (!isObject(municipality)) {
        fail(path, 'オブジェクトが必要です');
        return;
      }
      string(municipality.name, `${path}.name`);
      string(municipality.yomi, `${path}.yomi`);
      if (typeof municipality.yomi === 'string' && !/^[ぁ-ゖー]+$/.test(municipality.yomi)) fail(`${path}.yomi`, 'ひらがなのみ使用できます');
      string(municipality.area, `${path}.area`, { empty: true });
      string(municipality.iryo, `${path}.iryo`);
      string(municipality.iryoChip, `${path}.iryoChip`);
      string(municipality.kyushoku, `${path}.kyushoku`);
      string(municipality.kyushokuChip, `${path}.kyushokuChip`);
      string(municipality.sonota, `${path}.sonota`, { empty: true });
      string(municipality.chuKyushoku, `${path}.chuKyushoku`);
      string(municipality.hoikuMusho, `${path}.hoikuMusho`);
      if (Object.hasOwn(municipality, 'chuKyushokuG1') && typeof municipality.chuKyushokuG1 !== 'boolean') fail(`${path}.chuKyushokuG1`, '真偽値が必要です');
      number(municipality.hoiku, `${path}.hoiku`, { integer: true });
      number(municipality.gakudo, `${path}.gakudo`, { nullable: true, integer: true });
      number(municipality.ninshoMax, `${path}.ninshoMax`, { nullable: true, integer: true });
      httpsUrl(municipality.url, `${path}.url`);

      for (const key of ['bs', 'keizai', 'ninsho', 'yochien']) optionalString(municipality, key, path, { nullable: key === 'ninsho' });
      for (const key of ['bsImpl', 'iryoPlus', 'gakudoNone']) {
        if (Object.hasOwn(municipality, key)) boolean(municipality[key], `${path}.${key}`);
      }
      for (const key of ['extraCount', 'maru']) {
        if (Object.hasOwn(municipality, key)) number(municipality[key], `${path}.${key}`, { integer: true });
      }
      if (Object.hasOwn(municipality, 'checked')) {
        string(municipality.checked, `${path}.checked`);
        if (typeof municipality.checked === 'string' && !/^\d{4}-\d{2}(?:-\d{2})?$/.test(municipality.checked)) {
          fail(`${path}.checked`, 'YYYY-MMまたはYYYY-MM-DD形式が必要です');
        }
      }

      if (array(municipality.tags, `${path}.tags`)) {
        municipality.tags.forEach((value, itemIndex) => string(value, `${path}.tags[${itemIndex}]`));
      }
      if (Object.hasOwn(municipality, 'marubatsu') && array(municipality.marubatsu, `${path}.marubatsu`)) {
        municipality.marubatsu.forEach((value, itemIndex) => string(value, `${path}.marubatsu[${itemIndex}]`));
      }
      for (const key of ['birth', 'bday']) {
        if (!array(municipality[key], `${path}.${key}`)) continue;
        municipality[key].forEach((benefit, benefitIndex) => {
          const benefitPath = `${path}.${key}[${benefitIndex}]`;
          if (!isObject(benefit)) {
            fail(benefitPath, 'オブジェクトが必要です');
            return;
          }
          string(benefit.label, `${benefitPath}.label`);
          if (key === 'bday') number(benefit.age, `${benefitPath}.age`);
          if (array(benefit.amounts, `${benefitPath}.amounts`)) {
            if (benefit.amounts.length !== 3) fail(`${benefitPath}.amounts`, '第1子・第2子・第3子以降の3要素が必要です');
            benefit.amounts.forEach((amount, amountIndex) => number(amount, `${benefitPath}.amounts[${amountIndex}]`, { integer: true }));
          }
        });
      }
      if (Object.hasOwn(municipality, 'tsuki') && array(municipality.tsuki, `${path}.tsuki`)) {
        municipality.tsuki.forEach((benefit, benefitIndex) => {
          const benefitPath = `${path}.tsuki[${benefitIndex}]`;
          if (!isObject(benefit)) {
            fail(benefitPath, 'オブジェクトが必要です');
            return;
          }
          string(benefit.label, `${benefitPath}.label`);
          number(benefit.from, `${benefitPath}.from`);
          number(benefit.to, `${benefitPath}.to`);
          number(benefit.monthly, `${benefitPath}.monthly`, { integer: true });
          if (Object.hasOwn(benefit, 'homeOnly') && typeof benefit.homeOnly !== 'boolean') fail(`${benefitPath}.homeOnly`, '真偽値が必要です');
          if (Number.isFinite(benefit.from) && Number.isFinite(benefit.to) && benefit.from >= benefit.to) {
            fail(benefitPath, 'fromはtoより小さい必要があります');
          }
        });
      }
      if (Object.hasOwn(municipality, 'refs') && array(municipality.refs, `${path}.refs`)) {
        municipality.refs.forEach((reference, referenceIndex) => {
          referenceCount++;
          const referencePath = `${path}.refs[${referenceIndex}]`;
          if (!isObject(reference)) {
            fail(referencePath, 'オブジェクトが必要です');
            return;
          }
          string(reference.label, `${referencePath}.label`);
          httpsUrl(reference.url, `${referencePath}.url`);
        });
      }
    });
  }

  if (errors.length) {
    throw new Error(`prefs.json の検証に失敗しました（${errors.length}件）:\n- ${errors.join('\n- ')}`);
  }
  return { prefectures: Object.keys(prefs).length, municipalities: municipalityCount, references: referenceCount };
}

// script要素内でHTMLパーサーに解釈される文字をUnicodeエスケープする。
export const serializeJsonLd = value => JSON.stringify(value)
  .replace(/</g, '\\u003c')
  .replace(/>/g, '\\u003e')
  .replace(/&/g, '\\u0026')
  .replace(/\u2028/g, '\\u2028')
  .replace(/\u2029/g, '\\u2029');

// ---- よみがな（ひらがな）→ ヘボン式ローマ字（スラッグ用の簡易版） ----
const DIGRAPH = {
  きゃ:'kya',きゅ:'kyu',きょ:'kyo',しゃ:'sha',しゅ:'shu',しょ:'sho',ちゃ:'cha',ちゅ:'chu',ちょ:'cho',
  にゃ:'nya',にゅ:'nyu',にょ:'nyo',ひゃ:'hya',ひゅ:'hyu',ひょ:'hyo',みゃ:'mya',みゅ:'myu',みょ:'myo',
  りゃ:'rya',りゅ:'ryu',りょ:'ryo',ぎゃ:'gya',ぎゅ:'gyu',ぎょ:'gyo',じゃ:'ja',じゅ:'ju',じょ:'jo',
  びゃ:'bya',びゅ:'byu',びょ:'byo',ぴゃ:'pya',ぴゅ:'pyu',ぴょ:'pyo',
};
const MONO = {
  あ:'a',い:'i',う:'u',え:'e',お:'o',か:'ka',き:'ki',く:'ku',け:'ke',こ:'ko',さ:'sa',し:'shi',す:'su',せ:'se',そ:'so',
  た:'ta',ち:'chi',つ:'tsu',て:'te',と:'to',な:'na',に:'ni',ぬ:'nu',ね:'ne',の:'no',は:'ha',ひ:'hi',ふ:'fu',へ:'he',ほ:'ho',
  ま:'ma',み:'mi',む:'mu',め:'me',も:'mo',や:'ya',ゆ:'yu',よ:'yo',ら:'ra',り:'ri',る:'ru',れ:'re',ろ:'ro',
  わ:'wa',を:'o',ん:'n',が:'ga',ぎ:'gi',ぐ:'gu',げ:'ge',ご:'go',ざ:'za',じ:'ji',ず:'zu',ぜ:'ze',ぞ:'zo',
  だ:'da',ぢ:'ji',づ:'zu',で:'de',ど:'do',ば:'ba',び:'bi',ぶ:'bu',べ:'be',ぼ:'bo',ぱ:'pa',ぴ:'pi',ぷ:'pu',ぺ:'pe',ぽ:'po',ー:'',
};
export function romaji(kana) {
  let out = '', i = 0, prev = '';
  while (i < kana.length) {
    if (kana[i] === 'っ') { // 促音: 次の音の子音を重ねる（chはtch）
      const next = DIGRAPH[kana.slice(i + 1, i + 3)] || MONO[kana[i + 1]] || '';
      out += next.startsWith('ch') ? 't' : next[0] || '';
      prev = 'っ'; i++; continue;
    }
    // 長音の「う」: 拗音（ちゅ・じゅ等）・ゆ・う の直後だけ省略（府中=fuchu・九十九里=kujukuri）。
    // く・つ等の後は形態素境界の可能性が高いので残す（勝浦=katsuura）
    if (kana[i] === 'う' && (prev === 'う' || prev === 'ゆ' || (DIGRAPH[prev] || '').endsWith('u'))) { i++; continue; }
    const two = DIGRAPH[kana.slice(i, i + 2)];
    if (two) { out += two; prev = two && kana.slice(i, i + 2); i += 2; continue; }
    out += MONO[kana[i]] ?? '';
    prev = kana[i];
    i++;
  }
  // お段・あ段の長音の簡略化（こうとう→koto、おおた→ota）。えい(ei)は残す
  return out.replace(/ou/g, 'o').replace(/oo/g, 'o').replace(/aa/g, 'a');
}

const SUFFIX = { 区: ['く', 'ku'], 市: ['し', 'shi'], 村: ['むら', 'mura'] };
export function slugOf(m) {
  const kind = m.name.at(-1);
  if (kind === '町') {
    const tail = m.yomi.endsWith('ちょう') ? 'ちょう' : 'まち';
    return romaji(m.yomi.slice(0, -tail.length)) + '-' + (tail === 'まち' ? 'machi' : 'cho');
  }
  const [yomi, roma] = SUFFIX[kind] || ['', ''];
  return romaji(yomi ? m.yomi.slice(0, -yomi.length) : m.yomi) + (roma ? '-' + roma : '');
}

// ---- 表示ヘルパー ----
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const man = n => n >= 10000 && n % 1000 === 0 ? `${(n / 10000).toLocaleString('ja-JP', { maximumFractionDigits: 1 })}万円` : `${n.toLocaleString('ja-JP')}円`;
const amounts3 = a => {
  if (!a || !a.length) return '';
  const [a1, a2, a3] = a;
  if (a1 === a2 && a2 === a3) return `子ども1人につき ${man(a1)}`;
  return `第1子 ${man(a1)}／第2子 ${man(a2)}／第3子以降 ${man(a3)}`;
};
const nl2p = s => esc(s).split('\n').filter(Boolean).map(l => `<p>${l}</p>`).join('');
// 金額・ポイント表現をコーラル色で強調（esc済みテキストに適用すること）
const mny = s => s.replace(/([0-9０-９][0-9０-９,，]*(?:\.[0-9]+)?万?円(?:相当)?(?:分)?|[0-9][0-9,]*万?ポイント)/g, '<b class="m">$1</b>');
// 「名称　説明」の全角スペース区切り行を <b>名称</b>: 説明 に変換
const nameDetail = line => {
  const i = line.search(/[　]/);
  return i > 0 ? `<b>${esc(line.slice(0, i))}</b>：${mny(esc(line.slice(i + 1).trim()))}` : mny(esc(line));
};
const layerGroup = (cls, badge, title, items) => items.length
  ? `<div class="lgroup"><span class="lay ${cls}">${badge}</span><span class="lg-t">${esc(title)}</span></div><ul>${items.join('')}</ul>` : '';
// 「、」「。」区切りの列挙文を項目に分割する（括弧の中は区切らない）
function splitItems(text) {
  const out = [];
  let buf = '', depth = 0;
  for (const ch of text) {
    if (ch === '（' || ch === '(') depth++;
    if (ch === '）' || ch === ')') depth = Math.max(0, depth - 1);
    if ((ch === '、' || ch === '。') && depth === 0) { if (buf.trim()) out.push(buf.trim()); buf = ''; continue; }
    buf += ch;
  }
  if (buf.trim()) out.push(buf.trim());
  return out;
}
const MUSHO_LABEL = { first: '第1子から独自に無償化', second: '第2子から独自に無償化', third: '第3子以降を独自に無償化' };
const TAG_LABELS = { sango: '産後ケア', helper: '家事・育児ヘルパー', byoji: '病児保育', ichiji: '一時預かり', jutaku: '住宅支援', ido: '移動支援', goods: '育児用品の支給', book: '絵本などのプレゼント', sitter: 'ベビーシッター補助' };

// ---- 回遊・ハブページ用の共通定義 ----
export const PREF_SLUG = { 東京都: 'tokyo', 神奈川県: 'kanagawa', 埼玉県: 'saitama', 千葉県: 'chiba' };
// '2026-11-02' → '2026年11月'
const ymLabel = s => { const [y, mo] = String(s).split('-'); return mo ? `${y}年${Number(mo)}月` : String(s); };
// 自治体独自の出産・誕生時の給付（第1子・現金/ポイント等の合計）。国・都県の共通給付は含まない
export const ownFirst = m => [...(m.birth || []), ...(m.bday || [])].reduce((sum, b) => sum + (b.amounts?.[0] || 0), 0);
const MUSHO_SHORT = { first: '第1子から', second: '第2子から', third: '第3子から', none: '—' };

const RANKINGS = [
  { slug: 'shussan-kyufu', nav: '出産・誕生の独自給付ランキング',
    title: '出産・誕生でもらえる独自給付が多い市区町村ランキング' },
  { slug: 'hoikuryo-mushoka', nav: '0〜2歳の保育料が無償の自治体',
    title: '0〜2歳の保育料が無償になる市区町村一覧' },
  { slug: 'kyushoku-mushoka', nav: '小中学校の給食費が無償の自治体',
    title: '小中学校の給食費が無償の市区町村一覧' },
  { slug: 'taiki-jido-zero', nav: '保育所の待機児童ゼロの自治体',
    title: '保育所の待機児童がゼロの市区町村一覧' },
];

// ランキングの絞り込みエリア。23区の5区分は不動産・住宅情報で一般的な分け方
// （都心5区／城南／城西／城北／城東）。区名はビルド時にデータと突き合わせて検証する
export const SCOPES = [
  { key: '', label: '1都3県', title: '1都3県', group: 0, test: () => true },
  { key: 'tokyo-23ku', label: '東京23区', title: '東京23区', group: 1, test: r => r.pref === '東京都' && r.m.name.endsWith('区') },
  { key: 'toshin', label: '都心5区', title: '都心5区', group: 1, wards: ['千代田区', '中央区', '港区', '新宿区', '渋谷区'] },
  { key: 'jonan', label: '城南', title: '城南エリア', group: 1, wards: ['品川区', '目黒区', '大田区', '世田谷区'] },
  { key: 'josei', label: '城西', title: '城西エリア', group: 1, wards: ['中野区', '杉並区', '練馬区'] },
  { key: 'johoku', label: '城北', title: '城北エリア', group: 1, wards: ['文京区', '豊島区', '北区', '板橋区'] },
  { key: 'joto', label: '城東', title: '城東エリア', group: 1, wards: ['台東区', '墨田区', '江東区', '荒川区', '足立区', '葛飾区', '江戸川区'] },
  { key: 'tama', label: '多摩（市部）', title: '東京・多摩の市部', group: 2, test: r => r.pref === '東京都' && r.m.name.endsWith('市') },
  { key: 'tokyo-chouson', label: '町村・島しょ', title: '東京の町村・島しょ', group: 2, test: r => r.pref === '東京都' && /[町村]$/.test(r.m.name) },
  { key: 'tokyo', label: '東京都すべて', title: '東京都', group: 2, test: r => r.pref === '東京都' },
  { key: 'kanagawa', label: '神奈川県', title: '神奈川県', group: 3, test: r => r.pref === '神奈川県' },
  { key: 'saitama', label: '埼玉県', title: '埼玉県', group: 3, test: r => r.pref === '埼玉県' },
  { key: 'chiba', label: '千葉県', title: '千葉県', group: 3, test: r => r.pref === '千葉県' },
].map(sc => sc.wards ? { ...sc, test: r => r.pref === '東京都' && sc.wards.includes(r.m.name) } : sc);
const scopePath = (slug, sc) => `/ranking/${slug}/${sc.key ? sc.key + '/' : ''}`;
const AREA_NOTE = '23区のエリア区分：都心5区＝千代田・中央・港・新宿・渋谷／城南＝品川・目黒・大田・世田谷／城西＝中野・杉並・練馬／城北＝文京・豊島・北・板橋／城東＝台東・墨田・江東・荒川・足立・葛飾・江戸川';

// エリア切り替えタブ（静的リンク。各エリアが独立したURLを持つので検索結果にも出せる）
function scopeTabs(def, current) {
  const groups = [0, 1, 2, 3].map(g => SCOPES.filter(sc => sc.group === g));
  const themes = `<p class="scope-row themes">${RANKINGS.map(d => d === def
    ? `<a aria-current="page">${esc(d.nav)}</a>`
    : `<a href="${scopePath(d.slug, current)}">${esc(d.nav)}</a>`).join('')}</p>`;
  return `<nav class="scopes" aria-label="テーマとエリアを選ぶ">${themes}${groups.map(list => `<p class="scope-row">${list.map(sc => sc === current
    ? `<a aria-current="page">${esc(sc.label)}</a>`
    : `<a href="${scopePath(def.slug, sc)}">${esc(sc.label)}</a>`).join('')}</p>`).join('')}</nav>`;
}

// 自治体ページ・ハブページ共通のサイト内ナビ（孤立ページを作らないための相互リンク）
function siteNav() {
  return `<nav class="sitenav" aria-label="ほかのまとめ">
<p class="nav-h">都県別の子育て支援くらべ</p>
<p class="navlinks">${Object.entries(PREF_SLUG).map(([p, s]) => `<a href="/${s}/">${esc(p)}</a>`).join('')}</p>
<p class="nav-h">テーマ別の一覧</p>
<p class="navlinks">${RANKINGS.map(r => `<a href="/ranking/${r.slug}/">${esc(r.nav)}</a>`).join('')}</p>
</nav>`;
}

const BASE_CSS = `:root{--ground:#FBF6EE;--tint:#F5F1E8;--surface:#FFF;--ink:#14264E;--muted:#5A6B7E;--line:#EAE4D9;--joy:#BE4E4A;--joy-soft:#FBEBEA;--r:18px}
*{box-sizing:border-box}
body{margin:0;background:var(--ground);color:var(--ink);font-family:"Hiragino Maru Gothic ProN","ヒラギノ丸ゴ ProN",ui-rounded,"Hiragino Kaku Gothic ProN",sans-serif;line-height:1.75;font-size:15px}
main{max-width:720px;margin:0 auto;padding:20px 16px 48px}
main.wide{max-width:980px}
@media (min-width:641px){.kpis{grid-template-columns:repeat(4,1fr)}.cmp td{white-space:nowrap}}
.crumb{font-size:12px;color:var(--muted)}.crumb a{color:var(--muted)}
h1{font-size:24px;line-height:1.4;margin:10px 0 4px}
.sub{color:var(--muted);font-size:13px;margin:0 0 14px}
.chips{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 18px}
.st{background:var(--surface);border:1px solid var(--line);border-radius:999px;padding:6px 14px;font-size:13px}
.st b{color:var(--joy)}
section{background:var(--surface);border:1px solid var(--line);border-radius:var(--r);padding:18px 20px;margin:0 0 14px}
h2{font-size:16px;margin:0 0 10px;padding-left:10px;border-left:4px solid var(--joy)}
h3{font-size:14.5px;margin:14px 0 4px}
p{margin:6px 0}ul{margin:6px 0;padding-left:20px}li{margin:4px 0}
.chip{display:inline-block;background:var(--tint);border-radius:999px;padding:3px 12px;font-size:12.5px;margin:2px 4px 2px 0}
.note{font-size:12px;color:var(--muted)}
.krow{display:flex;gap:12px;padding:8px 0;border-top:1px dashed var(--line)}
.krow:first-of-type{border-top:0}
.krow .k{flex:0 0 58px;font-weight:700;font-size:13px;color:var(--muted)}
.bs-price{display:flex;justify-content:space-between;gap:10px;max-width:340px;padding:3px 0}
.bs-price b{color:var(--joy);font-variant-numeric:tabular-nums;white-space:nowrap}
b.m{color:var(--joy);font-variant-numeric:tabular-nums}
.lgroup{display:flex;align-items:center;gap:8px;margin:14px 0 4px}
.lgroup:first-child{margin-top:0}
.lg-t{font-size:13px;font-weight:700}
.lay{display:inline-block;font-size:11px;font-weight:700;color:#fff;border-radius:999px;padding:2px 10px;line-height:1.6}
.l-kuni{background:#7E90A3}.l-to{background:#14264E}.l-muni{background:var(--joy)}
.faq dt{font-weight:700;margin:12px 0 2px}.faq dt:first-child{margin-top:0}.faq dd{margin:0 0 0 1em}
.navlinks,.mlinks{display:flex;flex-wrap:wrap;gap:8px;font-size:13.5px;margin:6px 0 12px}
.navlinks a,.mlinks a{display:inline-block;background:var(--surface);border:1px solid var(--line);border-radius:999px;padding:6px 14px;text-decoration:none;color:var(--ink);line-height:1.4}
section .mlinks a{background:var(--tint);border-color:transparent}
.navlinks a:hover,.mlinks a:hover{border-color:var(--ink)}
.mlinks .sub-n{font-size:11px;color:var(--muted);margin-left:6px}
.scopes{background:var(--surface);border:1px solid var(--line);border-radius:var(--r);padding:10px 14px;margin:0 0 14px}
.scope-row{display:flex;flex-wrap:wrap;gap:6px;margin:4px 0}
.scope-row+.scope-row{border-top:1px dashed var(--line);padding-top:8px}
.scopes a{display:inline-block;font-size:13px;padding:5px 12px;border-radius:999px;background:var(--tint);color:var(--ink);text-decoration:none;line-height:1.4}
.scopes a[aria-current]{background:var(--ink);color:#fff;font-weight:700}
.themes a{background:var(--surface);border:1px solid var(--line)}
.themes a[aria-current]{background:var(--joy);border-color:var(--joy)}
.empty{color:var(--muted);text-align:center;padding:14px 0}
.kpis{display:grid;grid-template-columns:repeat(2,1fr);gap:10px;margin:4px 0 6px}
.kpi{background:var(--tint);border-radius:14px;padding:12px 14px}
.kpi .v{font-size:26px;font-weight:700;color:var(--joy);line-height:1.2;font-variant-numeric:tabular-nums}
.kpi .v small{font-size:13px;color:var(--muted);font-weight:400;margin-left:2px}
.kpi .l{font-size:12.5px;line-height:1.5;margin-top:2px}
.rank{list-style:none;padding:0;margin:6px 0}
.rank li{display:flex;align-items:center;gap:10px;padding:8px 0;border-top:1px solid var(--line);margin:0}
.rank li:first-child{border-top:0}
.rank .no{flex:0 0 28px;height:28px;border-radius:50%;background:var(--tint);display:grid;place-items:center;font-size:13px;font-weight:700}
.rank li:nth-child(-n+3) .no{background:var(--joy);color:#fff}
.rank .nm{flex:1;min-width:0}
.rank .nm a{font-weight:700}
.rank .nm small{display:block;font-size:11.5px;color:var(--muted);line-height:1.5}
.rank .amt{font-weight:700;color:var(--joy);white-space:nowrap;font-variant-numeric:tabular-nums}
.sitenav{margin:22px 0 0;padding:16px 4px 0;border-top:1px solid var(--line)}
.nav-h{font-weight:700;font-size:13px;margin:8px 0 0}
table.cmp{border-collapse:collapse;width:100%;font-size:13.5px}
.cmp th,.cmp td{border-bottom:1px solid var(--line);padding:10px 8px;text-align:left;vertical-align:top}
.cmp thead th{font-size:12px;color:var(--muted);font-weight:400;line-height:1.4}
.cmp tbody th{white-space:nowrap;font-size:14.5px}
.cmp tbody tr:nth-child(even){background:#FCFAF6}
.cmp td.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.good{color:var(--joy);font-weight:700}
.dim{color:#9AA5B1}
.pf{display:block;font-size:11px;color:var(--muted);font-weight:400}
@media (max-width:640px){
  .cmp thead{display:none}
  .cmp,.cmp tbody,.cmp tr{display:block}
  .cmp tr{border:1px solid var(--line);border-radius:14px;padding:10px 14px;margin:0 0 10px;background:var(--surface)!important}
  .cmp tbody th{display:block;border:0;padding:0 0 6px;font-size:16px}
  .cmp td{display:flex;justify-content:space-between;gap:12px;border:0;border-top:1px dashed var(--line);padding:6px 0;text-align:right}
  .cmp td::before{content:attr(data-l);color:var(--muted);font-size:12.5px;text-align:left;flex:0 0 auto}
  .cmp td.n{text-align:right}
}
.cta{display:block;text-align:center;background:linear-gradient(135deg,#2A4173,#14264E);color:#fff;text-decoration:none;border-radius:999px;padding:15px 20px;font-weight:700;margin:22px 0 10px}
a{color:#2A4173}
footer{font-size:11.5px;color:var(--muted);text-align:center;padding:8px 16px 32px}`;

// 生成ページ共通のHTML骨格
function shell({ title, ogTitle, desc, url, ld, body, ogType = 'article', footer, wide = false }) {
  return `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${url}">
<link rel="icon" href="/favicon.ico" sizes="48x48">
<link rel="icon" type="image/png" sizes="192x192" href="/img/icon-192.png">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<meta property="og:type" content="${ogType}">
<meta property="og:site_name" content="クラベビー">
<meta property="og:locale" content="ja_JP">
<meta property="og:title" content="${esc(ogTitle || title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${ORIGIN}/img/onb-1.jpg">
<meta name="twitter:card" content="summary">
<script type="application/ld+json">${ld}</script>
<style>
${BASE_CSS}
</style>
</head>
<body>
<main${wide ? ' class="wide"' : ''}>
${body}
${siteNav()}
</main>
<footer>${footer}<br>運営会社：<a href="https://pint.co.jp/" target="_blank" rel="noopener">株式会社PINT</a></footer>
</body>
</html>
`;
}

function section(title, body) {
  return body ? `<section><h2>${esc(title)}</h2>${body}</section>` : '';
}

// keizaiテキストを 国／自治体独自 の2層に分けて整形する（都県共通分は「◯◯の共通制度」節に譲る）。
// birth/bday の構造化データと重複する行は構造化側（金額の内訳つき）を優先する
const baseLabel = l => l.replace(/[（(][^）)]*[）)]/g, '').trim();
const ageLabel = a => Number.isInteger(a) ? `${a}歳` : `${Math.floor(a)}歳${Math.round((a % 1) * 12)}か月`;
const bdayWhen = b => Number.isInteger(b.age) && /誕生|バースデー/.test(b.label) ? `${ageLabel(b.age)}のお誕生日` : `${ageLabel(b.age)}時点`;

function renderKeizai(m, pref) {
  const kuni = [], muni = [];
  const ownLabels = [...(m.birth || []), ...(m.bday || [])].map(b => b.label);
  for (const line of (m.keizai || '').split('\n').filter(Boolean)) {
    if (line.startsWith('【都】') || line.startsWith('【県】')) continue;
    if (line.startsWith('【国】')) { kuni.push(`<li>${nameDetail(line.replace('【国】', '').trim())}</li>`); continue; }
    // 構造化側のラベルに括弧書き（例: 出産助成金（上限））があっても、同じ給付の行は重ねて出さない
    if (ownLabels.some(l => line.startsWith(l) || (baseLabel(l).length >= 3 && line.startsWith(baseLabel(l))))) continue;
    muni.push(`<li>${nameDetail(line)}</li>`);
  }
  const own = [
    ...(m.birth || []).map(b => `<li><b>${esc(b.label)}</b>：${mny(esc(amounts3(b.amounts)))}</li>`),
    ...(m.bday || []).map(b => `<li><b>${esc(b.label)}</b>（${bdayWhen(b)}）：${mny(esc(amounts3(b.amounts)))}</li>`),
    ...muni,
  ];
  return [
    layerGroup('l-muni', '独自', `${m.name}の独自給付・支援`, own),
    layerGroup('l-kuni', '国', '全国共通', kuni),
    `<p class="note">このほか、${esc(pref)}共通の給付は下の「${esc(pref)}の共通制度」をご覧ください。</p>`,
  ].join('');
}

// bsテキスト（「対象児童」「補助金額」の2見出し構成）をラベル付きの行に整形する
function renderBs(bs) {
  if (!bs) return '';
  const parts = { intro: [], 対象児童: [], 補助金額: [], notes: [] };
  let cur = 'intro';
  for (const line of bs.split('\n').filter(Boolean)) {
    if (line === '対象児童' || line === '補助金額') { cur = line; continue; }
    if (/^[（(]/.test(line)) { parts.notes.push(line.replace(/^[（(]|[）)]$/g, '')); continue; }
    parts[cur].push(line);
  }
  // 金額行: 「児童一人1時間当たり」は単位注記。金額部分を強調表示する
  const priceRows = [];
  let unit = '';
  for (const line of parts['補助金額']) {
    if (/当たり$/.test(line) || !/[0-9０-９]/.test(line)) { unit = line; continue; }
    // 「時間帯　金額円（注記）」形式。時間帯なし（金額のみ）や金額を含まない行にも対応
    const mm = line.match(/^(.*?)[　\s]*([0-9,０-９，]+円)[　\s]*(（.*）)?$/);
    if (mm) {
      priceRows.push(`<div class="bs-price"><span>${esc(mm[1] || unit || '補助額')}</span><b>${esc(mm[2])}</b></div>`
        + (mm[3] ? `<p class="note">※ ${esc(mm[3].replace(/^（|）$/g, ''))}</p>` : ''));
    } else {
      priceRows.push(`<p>${esc(line)}</p>`);
    }
  }
  return [
    parts.intro.length ? `<p>${esc(parts.intro.join('。'))}</p>` : '',
    `<div class="krow"><span class="k">対象</span><span>${esc(parts['対象児童'].join('、'))}</span></div>`,
    `<div class="krow"><span class="k">補助額</span><div>${unit ? `<p class="note" style="margin:0 0 4px">${esc(unit)}</p>` : ''}${priceRows.join('')}</div></div>`,
    parts.notes.length ? `<p class="note">※ ${esc(parts.notes.join('。'))}</p>` : '',
  ].join('');
}

// 自治体ページのFAQ（検索クエリ「◯◯区 医療費 何歳まで」等に直接答える。本文とJSON-LDで同じ内容を出す）
function faqItems(m, pref, conf) {
  const items = [
    [`${m.name}の子ども医療費は何歳まで助成されますか？`, `${m.iryo}（要約：${m.iryoChip}）`],
    [`${m.name}の学校給食費は無償ですか？`, m.kyushoku],
  ];
  if (m.hoiku != null) {
    items.push([`${m.name}の保育所の待機児童数は？`,
      `${conf.asof?.hoiku || ''}時点で${m.hoiku}人です。${m.gakudo != null ? `学童クラブの待機児童は${conf.asof?.gakudo || ''}時点で${m.gakudo}人です。` : ''}`]);
  }
  const own = [...(m.birth || []), ...(m.bday || [])];
  if (own.length) {
    items.push([`${m.name}で出産・子育て時にもらえる独自の給付は？`,
      own.map(b => `${b.label}（${amounts3(b.amounts)}）`).join('、') + `があります。このほか国の妊婦のための支援給付（子ども1人につき計10万円）${pref === '東京都' ? 'や東京都の赤ちゃんファースト・018サポート' : ''}などの共通制度も受けられます。`]);
  }
  if (m.hoikuMusho && MUSHO_LABEL[m.hoikuMusho]) {
    items.push([`${m.name}の0〜2歳の保育料は無償ですか？`, `認可保育所の0〜2歳児の保育料を${MUSHO_SHORT[m.hoikuMusho]}無償化しています（3〜5歳は国の制度で全国共通の無償化）。`]);
  }
  return items;
}

function renderPage(m, pref, conf, slug, related) {
  const prefItems = conf.prefItems;
  const url = `${ORIGIN}/${slug}/`;
  const updated = m.checked || '2026-07';
  const chips = [
    ['医療費', m.iryoChip], ['給食', m.kyushokuChip],
    ['保育所待機児童', m.hoiku != null ? `${m.hoiku}人` : null],
    ['学童クラブ待機', m.gakudo != null ? `${m.gakudo}人` : m.gakudoNone ? '実施なし' : null],
  ].filter(([, v]) => v);
  const first = ownFirst(m);
  const desc = `${m.name}の子育て支援制度まとめ。医療費助成は${m.iryoChip}、給食は${m.kyushokuChip}、保育所待機児童は${m.hoiku}人。${first > 0 ? `出産・誕生時の独自給付は第1子で計${man(first)}。` : ''}妊娠・出産の給付や独自支援を一覧で確認できます（${ymLabel(updated)}時点）。`;

  const tagChips = (m.tags || []).map(t => TAG_LABELS[t]).filter(Boolean).map(t => `<span class="chip">${esc(t)}</span>`).join('');
  const refLinks = (m.refs || []).map(r => `<li><a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.label)}</a></li>`).join('');
  const prefList = (prefItems || []).map(i => `<li>${mny(esc(i[0]))}</li>`).join('');
  const faq = faqItems(m, pref, conf);
  const prefSlug = PREF_SLUG[pref];

  const ld = serializeJsonLd({
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'BreadcrumbList', itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'クラベビー', item: ORIGIN + '/' },
        { '@type': 'ListItem', position: 2, name: `${pref}の子育て支援`, item: `${ORIGIN}/${prefSlug}/` },
        { '@type': 'ListItem', position: 3, name: `${m.name}の子育て支援`, item: url },
      ]},
      { '@type': 'WebPage', name: `${m.name}の子育て支援制度まとめ`, url, dateModified: updated,
        description: desc, isPartOf: { '@type': 'WebSite', name: 'クラベビー', url: ORIGIN + '/' },
        about: { '@type': 'AdministrativeArea', name: m.name, containedInPlace: { '@type': 'AdministrativeArea', name: pref } } },
      { '@type': 'FAQPage', mainEntity: faq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) },
    ],
  });

  const body = `<nav class="crumb"><a href="/">クラベビー</a> › <a href="/${prefSlug}/">${esc(pref)}</a> › ${esc(m.name)}</nav>
<h1>${esc(m.name)}の子育て支援制度まとめ</h1>
<p class="sub">${esc(pref)}${m.area ? '・' + esc(m.area) : ''}／${ymLabel(updated)}時点の公表情報にもとづく</p>
<div class="chips">${chips.map(([k, v]) => `<span class="st">${esc(k)} <b>${esc(v)}</b></span>`).join('')}</div>

${section('子ども医療費の助成', `<p>${mny(esc(m.iryo))}</p>`)}
${section('学校給食費', `<p>${mny(esc(m.kyushoku))}</p>`)}
${section('保育・幼稚園', [
  m.hoiku != null ? `<div class="krow"><span class="k">待機児童</span><span>保育所 <b class="m">${m.hoiku}人</b>${m.gakudo != null ? `／学童クラブ <b class="m">${m.gakudo}人</b>` : m.gakudoNone ? '／学童クラブ 実施なし' : ''}</span></div>` : '',
  m.hoikuMusho && MUSHO_LABEL[m.hoikuMusho] ? `<div class="krow"><span class="k">保育料</span><span>${MUSHO_LABEL[m.hoikuMusho]}</span></div>` : '',
  m.ninsho ? `<div class="krow"><span class="k">認可外</span><span>${mny(esc(m.ninsho))}</span></div>` : '',
  m.yochien ? `<div class="krow"><span class="k">幼稚園</span><span>${mny(esc(m.yochien))}</span></div>` : '',
].join(''))}
${section('妊娠・出産・子育てでもらえるもの', renderKeizai(m, pref))}
${section('ベビーシッター利用支援', renderBs(m.bs))}
${section(`${m.name}ならではの支援`, m.sonota ? `<ul>${splitItems(m.sonota).map(s => `<li>${mny(esc(s))}</li>`).join('')}</ul>` : '')}
${section('そのほかの制度（公表情報からの抽出）', tagChips ? `<p>${tagChips}</p><p class="note">公表資料のキーワードから機械抽出したものです。実施状況は公式サイトでご確認ください。</p>` : '')}
${section(`${pref}の共通制度`, prefList ? `<ul>${prefList}</ul>` : '')}
${section('よくある質問', `<dl class="faq">${faq.map(([q, a]) => `<dt>${esc(q)}</dt><dd>${mny(esc(a))}</dd>`).join('')}</dl>`)}
${section('出典・公式情報', `<ul><li><a href="${esc(m.url)}" target="_blank" rel="noopener">${esc(m.name)} 子育て支援 公式ページ</a></li>${refLinks}</ul><p class="note">確認日: ${updated}。制度は変更される場合があります。最新情報は必ず公式サイトでご確認ください。</p>`)}

<a class="cta" href="/">${esc(m.name)}をほかの自治体とくらべてみる →</a>
<p class="note">「クラベビー」では、1都3県212市区町村の子育て支援を、ご家族の条件に合わせた受給見込み額つきで比較できます。</p>
${related.length ? `<section><h2>${esc(m.area && pref === '東京都' ? `${pref}${m.area}` : pref)}のほかの自治体</h2><p class="mlinks">${related.map(r => `<a href="/${r.slug}/">${esc(r.name)}</a>`).join('')}</p><p><a href="/${prefSlug}/">${esc(pref)}の全${conf.munis.length}自治体をくらべる →</a></p></section>` : ''}`;

  return shell({
    title: `${m.name}の子育て支援まとめ【${ymLabel(updated)}】医療費・給食費・待機児童・出産給付｜クラベビー`,
    ogTitle: `${m.name}の子育て支援制度まとめ`,
    desc, url, ld, body,
    footer: `© クラベビー｜掲載情報は${ymLabel(updated)}時点の概要です。金額・要件の正確な内容は各自治体の公式情報をご確認ください。`,
  });
}

// ---- 都県ハブ・テーマ別一覧ページ ----
const muniCell = (r, withPref = false) => `<th><a href="/${r.slug}/">${esc(r.m.name)}</a>${withPref ? `<span class="pf">${esc(r.pref)}</span>` : ''}</th>`;

function hubShell({ path, title, h1, lead, desc, body, crumbs, items }) {
  const url = `${ORIGIN}${path}`;
  const ld = serializeJsonLd({
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'BreadcrumbList', itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'クラベビー', item: ORIGIN + '/' },
        ...crumbs.map((c, i) => ({ '@type': 'ListItem', position: i + 2, name: c[0], item: ORIGIN + c[1] })),
      ]},
      { '@type': 'CollectionPage', name: h1, url, description: desc, isPartOf: { '@type': 'WebSite', name: 'クラベビー', url: ORIGIN + '/' },
        mainEntity: { '@type': 'ItemList', numberOfItems: items.length,
          itemListElement: items.slice(0, 100).map((r, i) => ({ '@type': 'ListItem', position: i + 1, name: r.m.name, url: `${ORIGIN}/${r.slug}/` })) } },
    ],
  });
  return shell({
    title: `${title}｜クラベビー`, ogTitle: h1, desc, url, ld, ogType: 'website', wide: true,
    body: `<nav class="crumb"><a href="/">クラベビー</a>${crumbs.map(c => ` › ${esc(c[0])}`).join('')}</nav>
<h1>${esc(h1)}</h1>
<p class="sub">${lead}</p>
${body}
<a class="cta" href="/">ご家族の条件で受け取れる金額をくらべる →</a>
<p class="note">「クラベビー」では、お子さまの年齢や人数を入れると、自治体ごとに受けられる支援の概算額を並べて比較できます。</p>`,
    footer: '© クラベビー｜掲載情報は各自治体の公表資料にもとづく概要です。金額・要件の正確な内容は各自治体の公式情報をご確認ください。',
  });
}

function renderPrefHub(pref, conf, rows) {
  const n = rows.length;
  const iryo18 = rows.filter(r => r.m.iryoChip === '18歳まで負担なし').length;
  const kyu = rows.filter(r => r.m.chuKyushoku === 'all').length;
  const zero = rows.filter(r => r.m.hoiku === 0).length;
  const musho1 = rows.filter(r => r.m.hoikuMusho === 'first').length;
  // 東京都は島しょ部の高額給付が上位を占めるため、ハブでは23区の上位を出し、エリア別ランキングへ誘導する
  const isTokyo = pref === '東京都';
  const topPool = isTokyo ? rows.filter(SCOPES.find(sc => sc.key === 'tokyo-23ku').test) : rows;
  const top = [...topPool].sort((a, b) => ownFirst(b.m) - ownFirst(a.m)).filter(r => ownFirst(r.m) > 0).slice(0, 5);
  const shussan = RANKINGS[0];
  const areaLinks = isTokyo
    ? `<p class="nav-h">エリア別のランキング</p><p class="mlinks">${SCOPES.filter(sc => sc.group === 1 || sc.group === 2).map(sc => `<a href="${scopePath(shussan.slug, sc)}">${esc(sc.label)}</a>`).join('')}</p>`
    : `<p><a href="${scopePath(shussan.slug, SCOPES.find(sc => sc.key === PREF_SLUG[pref]))}">${esc(pref)}のランキングをすべて見る →</a></p>`;
  const prefList = (conf.prefItems || []).map(i => `<li>${mny(esc(i[0]))}</li>`).join('');
  const desc = `${pref}の全${n}市区町村の子育て支援を一覧で比較。18歳まで医療費負担なしは${iryo18}自治体、小中の給食費無償は${kyu}自治体、保育所の待機児童ゼロは${zero}自治体。医療費・給食費・待機児童・保育料・出産時の独自給付を表でくらべられます。`;
  const table = `<table class="cmp"><thead><tr><th>自治体</th><th>医療費</th><th>給食費</th><th>保育所<br>待機児童</th><th>0〜2歳<br>保育料無償</th><th>独自の出産・<br>誕生給付</th></tr></thead><tbody>${
    rows.map(r => {
      const f = ownFirst(r.m);
      return `<tr>${muniCell(r)}<td data-l="医療費"${r.m.iryoChip === '18歳まで負担なし' ? ' class="good"' : ''}>${esc(r.m.iryoChip)}</td><td data-l="給食費"${r.m.chuKyushoku === 'all' ? ' class="good"' : ''}>${esc(r.m.kyushokuChip)}</td><td data-l="保育所の待機児童" class="n${r.m.hoiku === 0 ? ' good' : ''}">${r.m.hoiku}人</td><td data-l="0〜2歳の保育料無償"${r.m.hoikuMusho === 'first' ? ' class="good"' : r.m.hoikuMusho === 'none' ? ' class="dim"' : ''}>${MUSHO_SHORT[r.m.hoikuMusho] || '—'}</td><td data-l="独自の出産・誕生給付（第1子）" class="n${f ? '' : ' dim'}">${f ? man(f) : 'なし'}</td></tr>`;
    }).join('')
  }</tbody></table>`;
  return hubShell({
    path: `/${PREF_SLUG[pref]}/`,
    title: `${pref}の子育て支援を全${n}市区町村で比較【医療費・給食費・待機児童】`,
    h1: `${pref}の子育て支援 市区町村くらべ（全${n}自治体）`,
    lead: `保育所待機児童数は${esc(conf.asof.hoiku)}時点、そのほかは各自治体の公表情報にもとづく`,
    desc, crumbs: [[`${pref}の子育て支援`, `/${PREF_SLUG[pref]}/`]], items: rows,
    body: `${section('ひと目でわかる' + pref + 'の子育て支援', `<div class="kpis">${[
  [iryo18, '医療費が18歳まで<br>自己負担なし'], [kyu, '小・中学校の<br>給食費が無償'],
  [zero, '保育所の<br>待機児童ゼロ'], [musho1, '0〜2歳の保育料が<br>第1子から無償'],
].map(([v, l]) => `<div class="kpi"><div class="v">${v}<small>/ ${n}自治体</small></div><div class="l">${l}</div></div>`).join('')}</div>`)}
${top.length ? section(`出産・誕生時の独自給付が多い${isTokyo ? '23区' : '自治体'}（第1子）`, `<ol class="rank">${top.map((r, i) => `<li><span class="no">${i + 1}</span><span class="nm"><a href="/${r.slug}/">${esc(r.m.name)}</a></span><span class="amt">${man(ownFirst(r.m))}</span></li>`).join('')}</ol>${areaLinks}`) : ''}
${section(`${pref}の全${n}自治体の比較表`, `${table}<p class="note">赤字は手厚い項目です。自治体名をタップすると、その自治体の制度の詳細ページを開きます。「独自の出産・誕生給付」は自治体独自の現金・ポイント・商品券等の合計で、国・都県の共通給付は含みません。</p>`)}
${section(`${pref}の共通制度（全自治体で利用可）`, prefList ? `<ul>${prefList}</ul>` : '')}`,
  });
}

const groupByPref = rows => Object.keys(PREF_SLUG).map(p => [p, rows.filter(r => r.pref === p)]).filter(([, rs]) => rs.length);
const linkList = rs => `<p class="mlinks">${rs.map(r => `<a href="/${r.slug}/">${esc(r.m.name)}</a>`).join('')}</p>`;

function renderRanking(def, all, prefs, sc) {
  const pool = all.filter(sc.test);
  const where = sc.key ? sc.title : '1都3県';
  const whereFull = sc.key ? `${sc.title}（${pool.length}自治体）` : '東京・神奈川・埼玉・千葉の212市区町村';
  const title = `${def.title}【${where}】`;
  const path = scopePath(def.slug, sc);
  const crumbs = sc.key ? [[def.nav, `/ranking/${def.slug}/`], [where, path]] : [[def.nav, path]];
  const tabs = scopeTabs(def, sc);
  const areaNote = sc.group === 1 ? `<p class="note">${AREA_NOTE}</p>` : '';
  const empty = msg => `<p class="empty">${msg}</p>`;
  const page = (items, lead, desc, body) => hubShell({ path, title, h1: title, crumbs, items, lead, desc, body: tabs + body + areaNote });
  const asofHoiku = prefs['東京都']?.asof?.hoiku || '';
  // 1つの都県内だけを見ているときは都県見出しを省く
  const grouped = (rs, render) => {
    const g = groupByPref(rs);
    return g.length === 1 && sc.key ? render(g[0][1]) : g.map(([p, x]) => `<h3>${esc(p)}（${x.length}自治体）</h3>${render(x)}`).join('');
  };

  if (def.slug === 'shussan-kyufu') {
    const rows = pool.filter(r => ownFirst(r.m) > 0).sort((a, b) => ownFirst(b.m) - ownFirst(a.m) || a.m.yomi.localeCompare(b.m.yomi, 'ja'));
    let rank = 0, prev = null;
    const lis = rows.map((r, i) => { const v = ownFirst(r.m); if (v !== prev) { rank = i + 1; prev = v; }
      return `<li><span class="no">${rank}</span><span class="nm"><a href="/${r.slug}/">${esc(r.m.name)}</a><small>${sc.group === 1 ? '' : esc(r.pref) + '｜'}${[...r.m.birth, ...r.m.bday].filter(b => b.amounts[0] > 0).map(b => esc(b.label)).join('、')}</small></span><span class="amt">${man(v)}</span></li>`; }).join('');
    const none = pool.filter(r => !ownFirst(r.m));
    const t = rows.slice(0, 3).map(r => `${r.m.name}（${man(ownFirst(r.m))}）`).join('、');
    return page(rows, `${esc(whereFull)}のうち、自治体独自の給付がある${rows.length}自治体を比較`,
      `${where}の市区町村のうち、出産・誕生時に自治体独自の給付がある${rows.length}自治体を金額順にランキング。${t ? `上位は${t}。` : ''}国・都県の共通給付を除いた、第1子の場合の合計額です。`,
      section('ランキング（第1子の場合）', `${rows.length ? `<ol class="rank">${lis}</ol>` : empty('このエリアには独自給付のある自治体がありません')}
${none.length && sc.key ? `<p class="note">独自給付なし：${none.map(r => `<a href="/${r.slug}/">${esc(r.m.name)}</a>`).join('、')}</p>` : ''}
<p class="note">出産祝い金・出産費助成・誕生日の給付など、自治体独自の現金・ポイント・商品券・利用券の第1子分を合計しています。国の妊婦のための支援給付（計10万円）や東京都の赤ちゃんファースト（10万円相当〜）など、都県・国の共通給付は含みません。第2子以降で金額が上がる自治体もあります。</p>`));
  }
  if (def.slug === 'hoikuryo-mushoka') {
    const by = k => pool.filter(r => r.m.hoikuMusho === k);
    const f = by('first'), s2 = by('second'), s3 = by('third'), no = by('none');
    const block = (label, rs) => rs.length ? `<h3>${label}（${rs.length}自治体）</h3>${groupByPref(rs).map(([p, x]) => `${sc.key && groupByPref(rs).length === 1 ? '' : `<p class="nav-h">${esc(p)}（${x.length}）</p>`}${linkList(x)}`).join('')}` : '';
    return page([...f, ...s2, ...s3], `${esc(whereFull)}の、認可保育所0〜2歳児クラスの保育料（3〜5歳は国の制度で全国無償）`,
      `${where}で0〜2歳の認可保育所の保育料を無償化している市区町村の一覧。第1子から無償は${f.length}自治体、第2子からは${s2.length}自治体、第3子以降は${s3.length}自治体。`,
      section('無償化の対象別の一覧', `${block('第1子から無償', f)}${block('第2子から無償', s2)}${block('第3子以降を無償', s3)}${f.length + s2.length + s3.length ? '' : empty('このエリアには独自に無償化している自治体がありません')}${no.length && sc.key ? `<p class="note">独自の無償化なし：${no.map(r => `<a href="/${r.slug}/">${esc(r.m.name)}</a>`).join('、')}</p>` : ''}<p class="note">東京都は令和7年9月から都の制度で0〜2歳の第1子の保育料を無償化しています。認可外保育施設や所得による条件など、詳細は各自治体のページと公式サイトをご確認ください。</p>`));
  }
  if (def.slug === 'kyushoku-mushoka') {
    const rows = pool.filter(r => r.m.chuKyushoku === 'all');
    const rest = pool.filter(r => r.m.chuKyushoku !== 'all');
    return page(rows, `${esc(whereFull)}のうち、小学校・中学校の両方で学校給食費が無償（実質無償を含む）の${rows.length}自治体`,
      `${where}の市区町村のうち、小学校・中学校の給食費がどちらも無償の${rows.length}自治体の一覧。小学校は国の制度で実質無償化が進む一方、中学校の無償化は自治体ごとに差があります。`,
      section(sc.key ? '一覧' : '都県別の一覧', `${rows.length ? grouped(rows, linkList) : empty('このエリアには小中とも無償の自治体がありません')}${rest.length && sc.key ? `<h3>中学校は一部補助など（${rest.length}自治体）</h3><p class="mlinks">${rest.map(r => `<a href="/${r.slug}/">${esc(r.m.name)}<small class="sub-n">${esc(r.m.kyushokuChip)}</small></a>`).join('')}</p>` : ''}<p class="note">時限措置（年度限定）の自治体を含みます。中学校が一部補助や第3子以降のみの自治体は含みません。各自治体のページで詳細をご確認ください。</p>`));
  }
  // taiki-jido-zero
  const rows = pool.filter(r => r.m.hoiku === 0);
  const rest = pool.filter(r => r.m.hoiku > 0).sort((a, b) => a.m.hoiku - b.m.hoiku);
  const chip = r => `<a href="/${r.slug}/">${esc(r.m.name)}${r.m.gakudo > 0 ? `<small class="sub-n">学童待機${r.m.gakudo}人</small>` : ''}</a>`;
  return page(rows, `${esc(asofHoiku)}時点（都県により基準日が異なります）。${esc(whereFull)}のうち保育所待機児童数が0人の${rows.length}自治体`,
    `${where}の市区町村のうち、保育所の待機児童がゼロの${rows.length}自治体の一覧。学童クラブの待機児童数もあわせて確認できます。`,
    section(sc.key ? '一覧' : '都県別の一覧', `${rows.length ? grouped(rows, x => `<p class="mlinks">${x.map(chip).join('')}</p>`) : empty('このエリアには待機児童ゼロの自治体がありません')}${rest.length && sc.key ? `<h3>待機児童がいる自治体（少ない順）</h3><p class="mlinks">${rest.map(r => `<a href="/${r.slug}/">${esc(r.m.name)}<small class="sub-n">${r.m.hoiku}人</small></a>`).join('')}</p>` : ''}<p class="note">「学童待機◯人」は学童クラブ（放課後児童クラブ）の待機児童数です。待機児童ゼロでも、希望の園に入れない「隠れ待機児童」がいる場合があります。地域・年齢別の空き状況は各自治体にご確認ください。</p>`));
}

// ---- 生成 ----
export function buildPages(prefs = PREFS) {
validatePrefs(prefs);
const write = (path, html) => {
  const dir = new URL(`../public/${path}`, import.meta.url);
  mkdirSync(dir, { recursive: true });
  writeFileSync(new URL('index.html', dir), html);
};
const sm = (path, lastmod, priority) => `  <url>
    <loc>${ORIGIN}${path}</loc>${lastmod ? `
    <lastmod>${lastmod}</lastmod>` : ''}
    <changefreq>monthly</changefreq>
    <priority>${priority}</priority>
  </url>`;

// 1) スラッグ確定（重複検査）
const slugs = new Map();
const all = [];
for (const [pref, conf] of Object.entries(prefs)) {
  if (!PREF_SLUG[pref]) throw new Error(`PREF_SLUG に都県が未定義: ${pref}`);
  for (const m of conf.munis) {
    const slug = slugOf(m);
    if (slugs.has(slug)) throw new Error(`スラッグ重複: ${slug} (${slugs.get(slug)} / ${m.name})`);
    slugs.set(slug, m.name);
    all.push({ m, pref, conf, slug });
  }
}
for (const reserved of [...Object.values(PREF_SLUG), 'ranking', 'img', 'api']) {
  if (slugs.has(reserved)) throw new Error(`自治体スラッグが予約パスと衝突: ${reserved}`);
}
const newest = list => list.map(r => r.m.checked).filter(Boolean).sort().at(-1);

// 2) 自治体ページ（同じ都県・エリアの近隣自治体へ相互リンク）
let count = 0;
const muniEntries = [];
const linkGroups = [];
for (const [pref, conf] of Object.entries(prefs)) {
  const rows = all.filter(r => r.pref === pref);
  const links = [];
  rows.forEach((r, i) => {
    if (TRIAL && !TRIAL.includes(r.m.name)) return;
    const pool = r.m.area && pref === '東京都' ? rows.filter(x => x.m.area === r.m.area) : rows;
    const at = pool.indexOf(r);
    const related = [...pool.slice(at + 1), ...pool.slice(0, at)].slice(0, 12)
      .map(x => ({ slug: x.slug, name: x.m.name }));
    write(`${r.slug}/`, renderPage(r.m, pref, conf, r.slug, related));
    muniEntries.push(sm(`/${r.slug}/`, r.m.checked, '0.7'));
    links.push(`<a href="/${r.slug}/">${esc(r.m.name)}</a>`);
    count++;
  });
  if (links.length) linkGroups.push(`<b><a href="/${PREF_SLUG[pref]}/">${esc(pref)}</a></b><p class="mlinks">${links.join('')}</p>`);
}

// 3) 都県ハブ・テーマ別一覧
const hubEntries = [];
for (const [pref, conf] of Object.entries(prefs)) {
  const rows = all.filter(r => r.pref === pref);
  write(`${PREF_SLUG[pref]}/`, renderPrefHub(pref, conf, rows));
  hubEntries.push(sm(`/${PREF_SLUG[pref]}/`, newest(rows), '0.8'));
}
for (const sc of SCOPES.filter(x => x.wards)) {
  const missing = sc.wards.filter(w => !all.some(r => r.pref === '東京都' && r.m.name === w));
  if (missing.length) throw new Error(`エリア定義の区名がデータにありません: ${sc.label} → ${missing.join(',')}`);
}
const wardSets = SCOPES.filter(x => x.wards).flatMap(x => x.wards);
if (new Set(wardSets).size !== 23 || wardSets.length !== 23) throw new Error('23区のエリア区分が重複・欠落しています');
for (const def of RANKINGS) {
  for (const sc of SCOPES) {
    const path = scopePath(def.slug, sc);
    write(path.slice(1), renderRanking(def, all, prefs, sc));
    hubEntries.push(sm(path, newest(all.filter(sc.test)), sc.key ? '0.6' : '0.8'));
  }
}

// sitemap.xml
const sitemapEntries = [sm('/', newest(all), '1.0'), ...hubEntries, ...muniEntries];
writeFileSync(new URL('../public/sitemap.xml', import.meta.url),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${sitemapEntries.join('\n')}\n</urlset>\n`);

// ビルド済みトップページのフッターに自治体・ハブへのリンクを注入（クローラの導線）
const indexPath = new URL('../public/index.html', import.meta.url);
const indexHtml = readFileSync(indexPath, 'utf8');
const marker = /<div id="muniLinks">\s*<\/div>/;
if (!marker.test(indexHtml)) throw new Error('public/index.html に <div id="muniLinks"></div> が見つかりません（先に scripts/build.mjs を実行してください）');
const hubLinks = `<b>テーマ別の一覧</b><p class="mlinks">${RANKINGS.map(r => `<a href="/ranking/${r.slug}/">${esc(r.nav)}</a>`).join('')}</p>`;
writeFileSync(indexPath, indexHtml.replace(marker, `<div id="muniLinks">${hubLinks}${linkGroups.join('')}</div>`));

console.log(`pages: ${count} municipalities + ${hubEntries.length} hubs, slugs: ${slugs.size} unique, sitemap: ${sitemapEntries.length} URLs, links injected`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) buildPages();
