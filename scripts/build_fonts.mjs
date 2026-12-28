// 字型裁切：只留站上會出現的字，產生 dist/fonts/*.woff2（由 scripts/bundle.py 呼叫，也可單獨跑 node scripts/build_fonts.mjs）
//
// 用字來源（取聯集）：
//   1. 介面：打包好的 dist/components-bundle.js＋index.html（註解已去掉）
//   2. 資料：Firestore 的薪資與比賽索引（薪資備註會出現介面沒有的字）；連不上就沿用上次清單（manifest 的 dataChars）
//   3. 固定：ASCII＋拉丁延伸 A（球員名的 ć、š、ö…），不必等資料出現才補
// 用字與設定都沒變就直接沿用現有檔案；原始檔缺了會依 styles/fonts.json 的固定版本下載並核對檢查碼。
// 沒打包到的字，瀏覽器會改用系統字顯示，下次打包就補上。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, '_local', 'fonts-src');
const OUT = path.join(ROOT, 'dist', 'fonts');
const MANIFEST = path.join(OUT, 'manifest.json');
const LOCK = JSON.parse(fs.readFileSync(path.join(ROOT, 'styles', 'fonts.json'), 'utf8'));
const DB = 'projects/wolves-traker/databases/(default)/documents';
// 會出現中文的資料文件。安全規則不准列出整個集合（firestore.rules），所以指名讀：賽季 × 種類，不存在的會略過。
// wolves_games_index 新增一種文件（新的字尾）時要加進 INDEX_KINDS，否則新字會用備援字型顯示
const INDEX_KINDS = ['pavg', 'preview', 'teams', ...['regular', 'playoffs', 'playin'].flatMap(t => [t, ...['lineups', 'avail', 'itg', 'itglite', 'pt'].map(k => `${t}_${k}`)])];
const dataDocs = () => {
    const out = ['wolves_salary/main'];
    for (let y = 2022; y <= new Date().getFullYear(); y++) INDEX_KINDS.forEach(k => out.push(`wolves_games_index/${y}-${String((y + 1) % 100).padStart(2, '0')}_${k}`));
    return out;
};

const sha = (b, algo = 'sha256') => crypto.createHash(algo).update(b).digest('hex');
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => String.fromCodePoint(a + i)).join('');
const uniq = (s) => [...new Set(s)].filter(c => c.codePointAt(0) >= 0x20).sort((a, b) => a.codePointAt(0) - b.codePointAt(0)).join('');
const LATIN = range(0x20, 0x7e) + range(0xa0, 0x17f);

// 和先前 Google Fonts 供應的範圍一致：箭頭、比較符號等在英數字型沒有供應，由後面的備援字型顯示，外觀才不會變
const NO_SYMBOL = /[\u2190\u2192\u2194-\u21ff\u2200-\u2211\u2213\u2214\u2216-\u22ff\u2460-\u27bf]/;
const latinOnly = (greek) => (c) => c.codePointAt(0) < 0x2e80 && !NO_SYMBOL.test(c) && (greek || !/[\u0370-\u03ff]/.test(c));
const FEATURES = ['ccmp', 'locl', 'kern', 'liga', 'clig', 'calt', 'rlig', 'mark', 'mkmk', 'halt', 'chws', 'palt', 'tnum'];
const FONTS = [
    { out: 'noto-sans-tc.woff2', src: 'NotoSansTC-wght.ttf', family: 'Noto Sans TC', weights: [400, 500, 700], axis: [400, 700], pick: (c) => c !== 'Σ' },
    { out: 'barlow-condensed-500.woff2', src: 'BarlowCondensed-Medium.ttf', family: 'Barlow Condensed', weights: [500], pick: latinOnly(false) },
    { out: 'barlow-condensed-600.woff2', src: 'BarlowCondensed-SemiBold.ttf', family: 'Barlow Condensed', weights: [600], pick: latinOnly(false) },
    { out: 'barlow-condensed-700.woff2', src: 'BarlowCondensed-Bold.ttf', family: 'Barlow Condensed', weights: [700], pick: latinOnly(false) },
    { out: 'jetbrains-mono.woff2', src: 'JetBrainsMono-wght.ttf', family: 'JetBrains Mono', weights: [400, 500, 600], axis: [400, 600], pick: latinOnly(true) },
];

const uiChars = () => uniq(fs.readFileSync(path.join(ROOT, 'dist', 'components-bundle.js'), 'utf8')
    + fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, ''));

async function dataChars(prev) {
    try {
        const r = await fetch(`https://firestore.googleapis.com/v1/${DB}:batchGet`, { method: 'POST',
            body: JSON.stringify({ documents: dataDocs().map(p => `${DB}/${p}`) }), signal: AbortSignal.timeout(10000) });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const text = [...(await r.text()).matchAll(/"stringValue": ("(?:[^"\\]|\\.)*")/g)].map(m => JSON.parse(m[1])).join('');
        return uniq(prev + text);   // 只增不減：資料改寫後舊字留著也不佔多少
    } catch (e) {
        console.log(`[提醒] 讀不到線上資料的用字（${e.message}），沿用上次清單`);
        return prev;
    }
}

async function source(name) {
    const file = path.join(SRC, name), { path: p, sha256 } = LOCK.sources[name];
    if (fs.existsSync(file)) {
        const b = fs.readFileSync(file);
        if (sha(b) === sha256) return b;
        console.log(`[提醒] ${name} 檢查碼不符，重新下載`);
    }
    const url = `https://raw.githubusercontent.com/google/fonts/${LOCK.commit}/ofl/${p.split('/').map(encodeURIComponent).join('/')}`;
    const r = await fetch(url);
    if (!r.ok) throw new Error(`下載 ${name} 失敗：HTTP ${r.status}`);
    const b = Buffer.from(await r.arrayBuffer());
    if (sha(b) !== sha256) throw new Error(`下載的 ${name} 檢查碼不符，未採用`);
    fs.mkdirSync(SRC, { recursive: true });
    fs.writeFileSync(file, b);
    console.log(`[OK] 已下載 ${name}`);
    return b;
}

const old = fs.existsSync(MANIFEST) ? JSON.parse(fs.readFileSync(MANIFEST, 'utf8')) : {};
const data = await dataChars(old.dataChars || '');
const chars = uniq(LATIN + uiChars() + data);
const key = sha(JSON.stringify([chars, LOCK, FONTS.map(f => [f.out, f.src, f.weights, f.axis, String(f.pick)]), FEATURES, String(NO_SYMBOL)]), 'sha1');
const ready = FONTS.every(f => fs.existsSync(path.join(OUT, f.out)));

if (ready && old.key === key) {
    console.log('[OK] 字型用字沒變，沿用現有檔案');
} else {
    const subsetFont = createRequire(import.meta.url)('subset-font');
    // 全部先在記憶體做完再寫檔：中途失敗時保留原本可用的字型
    const built = await Promise.all(FONTS.map(async f => [f.out, await subsetFont(await source(f.src), [...chars].filter(f.pick).join(''), {
        targetFormat: 'woff2', keepFeatures: FEATURES,
        ...(f.axis ? { variationAxes: { wght: { min: f.axis[0], max: f.axis[1] } } } : {}),
    })]));
    const licenses = await Promise.all(Object.keys(LOCK.sources).filter(n => n.startsWith('OFL-')).map(async n => [n, await source(n)]));
    fs.mkdirSync(OUT, { recursive: true });
    for (const [n, b] of [...built, ...licenses]) fs.writeFileSync(path.join(OUT, n), b);
    const added = [...chars].filter(c => !(old.chars || '').includes(c)).length;
    console.log(`[OK] dist/fonts（${(built.reduce((a, [, b]) => a + b.length, 0) / 1024).toFixed(1)} KB，${[...chars].length} 字${old.chars ? `，新增 ${added} 字` : ''}）`);
}
const css = FONTS.flatMap(f => {
    const v = sha(fs.readFileSync(path.join(OUT, f.out)), 'sha1').slice(0, 8);
    return f.weights.map(w => `@font-face{font-family:"${f.family}";font-style:normal;font-weight:${w};font-display:swap;src:url(fonts/${f.out}?v=${v}) format("woff2")}`);
}).join('');
fs.writeFileSync(MANIFEST, JSON.stringify({ key, chars, dataChars: data, css }, null, 1) + '\n');
