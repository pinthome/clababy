// app/index.html（可読ソース）→ public/index.html＋外部CSS/JS（配信用）を生成する。
// - CSPでinline scriptを禁止できるよう、JS/CSSはpublic配下の別ファイルに分離
// - JS: esbuildでミニファイ＋モジュールスコープの識別子をマングル
// - CSS: esbuildでミニファイ
// - HTMLコメント除去・行頭インデント除去
// - 著作権バナーを先頭に付与
// public/index.html は生成物なので直接編集しないこと（.gitignore済み）。
import { readFileSync, writeFileSync } from 'node:fs';
import { transformSync } from 'esbuild';

const SRC = new URL('../app/index.html', import.meta.url);
const OUT = new URL('../public/index.html', import.meta.url);
const CSS_OUT = new URL('../public/app.css', import.meta.url);
const ANALYTICS_OUT = new URL('../public/analytics.js', import.meta.url);
const APP_OUT = new URL('../public/app.js', import.meta.url);

const BANNER = '<!-- (c) 2026 クラベビー（clababy.com） All rights reserved. '
  + '本サイトのコード・データの無断転載・複製・自動取得（スクレイピング）を禁じます。 -->';

let html = readFileSync(SRC, 'utf8');

// アプリ本体を外部moduleへ分離（トップレベル識別子もマングルされる）
let appFound = false;
html = html.replace(/<script type="module">([\s\S]*?)<\/script>/, (_, js) => {
  appFound = true;
  const out = transformSync(js, { minify: true, format: 'esm', target: 'es2022', charset: 'utf8' });
  writeFileSync(APP_OUT, out.code);
  return '<script type="module" src="/app.js"></script>';
});
if (!appFound) throw new Error('app/index.html の <script type="module"> が見つかりません');

// GA4初期化コードを外部classic scriptへ分離
let analyticsFound = false;
html = html.replace(/<script>([\s\S]*?G-191KRRCF6H[\s\S]*?)<\/script>/, (_, js) => {
  analyticsFound = true;
  const out = transformSync(js, { minify: true, format: 'iife', target: 'es2022', charset: 'utf8' });
  writeFileSync(ANALYTICS_OUT, out.code);
  return '<script src="/analytics.js" defer></script>';
});
if (!analyticsFound) throw new Error('app/index.html のGA4初期化scriptが見つかりません');

// インラインCSSを外部ファイルへ分離
let cssFound = false;
html = html.replace(/<style>([\s\S]*?)<\/style>/, (_, css) => {
  cssFound = true;
  const out = transformSync(css, { loader: 'css', minify: true, charset: 'utf8' });
  writeFileSync(CSS_OUT, out.code);
  return '<link rel="stylesheet" href="/app.css">';
});
if (!cssFound) throw new Error('app/index.html の <style> が見つかりません');

// HTMLコメント除去＋行頭インデント除去（pre/textareaは無いこと前提）
html = html.replace(/<!--[\s\S]*?-->/g, '');
html = html.split('\n').map(l => l.replace(/^\s+/, '')).filter(l => l !== '').join('\n');

// バナーをDOCTYPE直後に挿入
html = html.replace(/^<!DOCTYPE html>/i, m => m + '\n' + BANNER);

writeFileSync(OUT, html);
console.log(`built public/index.html (${Buffer.byteLength(html)} bytes), app.css, analytics.js, app.js`);
