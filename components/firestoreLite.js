// Firestore 唯讀讀取層（2026-12-22 起，取代 Firebase SDK 的 firestore-lite；全站讀 Firestore 都經過這裡）
//   對外仍是 window.db＋window.firebaseModules（collection／doc／getDoc／getDocs／query／where／documentId），呼叫端寫法不變。
//   為什麼不用 SDK：規則是公開唯讀，直接打 REST 就能讀；SDK 要多載約 51 KB，而且每個請求都帶自訂標頭，
//   瀏覽器得先送一次跨網域預檢（OPTIONS），第一輪讀取因此多等約 1 秒。
//   做法：
//     1. 不帶自訂標頭、內容型別用 fetch 預設的 text/plain → 屬於「簡單請求」，不觸發預檢。
//        這種寫法不是官方文件保證的用法，所以失敗時自動改用 application/json 標準寫法再試一次
//     2. 同一時間（同一個 microtask）要的多份文件合併成一次 batchGet；實測 5 份合併約 0.56 秒，分開各讀中位數約 1.3 秒。
//        體積大的集合（BIG）各自一批，不拖住小文件
//     3. 合併批次被拒時（例如其中一個集合忘了發佈規則）改成逐份讀，只有真的有問題的那份報錯
//   錯誤物件帶 code（'permission-denied'／'unavailable'／'failed-precondition'…），與 SDK 同名，畫面判斷不用改
//   index.html 開頭的 __earlyDocs（[{ paths, p, t }]，索引回來後還會再加一批最新一場）：首頁文件在本檔載入前就先送出，
//   這裡直接接手結果；沒有、失敗或超過 60 秒就照常讀
(function () {
    const PROJECT = 'wolves-traker';
    const NAME = `projects/${PROJECT}/databases/(default)/documents`;
    const BASE = `https://firestore.googleapis.com/v1/${NAME}`;
    const BIG = new Set(['wolves_shotcharts', 'wolves_team_history', 'wolves_player_history']);

    // Firestore REST 的型別包裝 → 一般 JS 值。timestamp 保留 ISO 字串（前端沒有用到 Timestamp 物件）
    const decode = (v) => {
        if ('mapValue' in v) return decodeFields(v.mapValue.fields);
        if ('arrayValue' in v) return (v.arrayValue.values || []).map(decode);
        if ('integerValue' in v) return Number(v.integerValue);
        if ('doubleValue' in v) return Number(v.doubleValue);   // NaN／Infinity 以字串傳回
        if ('nullValue' in v) return null;
        for (const k in v) return v[k];                          // string／boolean／timestamp／reference…
        return null;
    };
    const decodeFields = (fields) => {
        const out = {};
        for (const k in (fields || {})) out[k] = decode(fields[k]);
        return out;
    };

    const makeError = (code, message) => { const e = new Error(message || code); e.name = 'FirestoreError'; e.code = code; return e; };
    const codeOf = (status) => String(status || 'unknown').toLowerCase().replace(/_/g, '-');
    // 錯誤主體可能是 { error } 或 [{ error }]（串流端點）；也可能讀到一半才附上錯誤
    const errorIn = (body) => { const hit = (Array.isArray(body) ? body : [body]).find(x => x && x.error); return hit ? hit.error : null; };

    const send = async (method, payload, json) => {
        let res;
        try {
            res = await fetch(`${BASE}:${method}`, { method: 'POST', body: JSON.stringify(payload), ...(json ? { headers: { 'Content-Type': 'application/json' } } : {}) });
        } catch (e) { throw makeError('unavailable', `連線失敗：${(e && e.message) || e}`); }
        let body = null;
        try { body = await res.json(); } catch (e) { throw makeError(res.ok ? 'unavailable' : 'unknown', `回應無法解析（HTTP ${res.status}）`); }
        const err = errorIn(body);
        if (err || !res.ok) throw makeError(codeOf(err && err.status), (err && err.message) || `HTTP ${res.status}`);
        return body;
    };
    // 權限、缺索引是明確的答案，重送也一樣；其餘（連線中斷、不接受 text/plain）改用標準寫法再試一次
    const FINAL_CODES = new Set(['permission-denied', 'failed-precondition', 'not-found', 'resource-exhausted']);
    const request = (method, payload) => send(method, payload, false)
        .catch(e => { if (FINAL_CODES.has(e.code)) throw e; return send(method, payload, true); });

    const snapOf = (path, fields) => ({ id: path.slice(path.lastIndexOf('/') + 1), exists: () => fields !== undefined, data: () => (fields === undefined ? undefined : decodeFields(fields)) });
    // batchGet 回應 → { 文件路徑: fields }；不存在的文件值為 undefined
    const pickDocs = (rows) => {
        const out = new Map();
        (rows || []).forEach(r => {
            if (r.found) out.set(r.found.name.slice(NAME.length + 1), r.found.fields || {});
            else if (r.missing) out.set(r.missing.slice(NAME.length + 1), undefined);
        });
        return out;
    };
    const batchGet = (paths) => request('batchGet', { documents: paths.map(p => `${NAME}/${p}`) }).then(pickDocs);

    // ── 合併：同一個 microtask 內的 getDoc 收成一批；同一份文件只要一次 ──
    let queue = null;   // Map：路徑 → [{ resolve, reject }]
    const settle = (waiters, path, docs) => {
        if (docs.has(path)) waiters.forEach(w => w.resolve(snapOf(path, docs.get(path))));
        else waiters.forEach(w => w.reject(makeError('unavailable', `回應缺少文件：${path}`)));
    };
    const runBatch = async (entries) => {
        const paths = entries.map(([p]) => p);
        try {
            const docs = await batchGet(paths);
            entries.forEach(([p, ws]) => settle(ws, p, docs));
        } catch (e) {
            if (entries.length > 1 && e.code !== 'unavailable') { entries.forEach(x => { runBatch([x]); }); return; }
            entries.forEach(([, ws]) => ws.forEach(w => w.reject(e)));
        }
    };
    const flush = () => {
        const groups = new Map();
        queue.forEach((ws, path) => {
            const coll = path.split('/')[0], g = BIG.has(coll) ? coll : '';
            if (!groups.has(g)) groups.set(g, []);
            groups.get(g).push([path, ws]);
        });
        queue = null;
        groups.forEach(runBatch);
    };
    const enqueue = (path) => new Promise((resolve, reject) => {
        if (!queue) { queue = new Map(); queueMicrotask(flush); }
        if (!queue.has(path)) queue.set(path, []);
        queue.get(path).push({ resolve, reject });
    });

    // index.html 先送出的首頁文件：每份只接手一次，之後（例如 5 分鐘後重讀索引）照常重新讀
    // 清單在本檔載入後還會變長（索引回來才知道最新一場），所以每次現查；過久沒人要的不用，免得拿到舊資料
    const EARLY_MS = 60000;
    const takeEarly = (path) => {
        const b = (window.__earlyDocs || []).find(x => x.paths.includes(path));
        if (!b) return null;
        b.paths = b.paths.filter(p => p !== path);
        return Date.now() - b.t < EARLY_MS ? b.p : null;
    };
    const getDoc = (ref) => {
        const p = takeEarly(ref.path);
        if (!p) return enqueue(ref.path);
        return p.then(rows => {
            const docs = pickDocs(rows);
            return docs.has(ref.path) ? snapOf(ref.path, docs.get(ref.path)) : enqueue(ref.path);
        }, () => enqueue(ref.path));
    };

    // ── 範圍查詢：只支援文件 ID 的範圍（欄位索引全部豁免，其他查詢本來就會被拒）──
    const OPS = { '>=': 'GREATER_THAN_OR_EQUAL', '<=': 'LESS_THAN_OR_EQUAL', '>': 'GREATER_THAN', '<': 'LESS_THAN', '==': 'EQUAL' };
    const DOC_ID = { fieldPath: '__name__' };
    const getDocs = (q) => {
        const filters = (q.filters || []).map(f => {
            if (f.field !== DOC_ID || !OPS[f.op]) throw makeError('invalid-argument', '只支援文件 ID 範圍查詢');
            return { fieldFilter: { field: DOC_ID, op: OPS[f.op], value: { referenceValue: `${NAME}/${q.coll}/${f.value}` } } };
        });
        const structuredQuery = { from: [{ collectionId: q.coll }],
            ...(q.fields ? { select: { fields: q.fields.map(f => ({ fieldPath: f })) } } : {}), ...(filters.length ? { where: { compositeFilter: { op: 'AND', filters } } } : {}) };
        return request('runQuery', { structuredQuery }).then(rows => {
            const docs = rows.filter(r => r.document).map(r => snapOf(r.document.name, r.document.fields || {}));
            return { docs, size: docs.length, empty: !docs.length };
        });
    };

    // 只取部分欄位（select）：整季快照一份約 0.6 MB，走勢只要其中一人的幾類。欄位名含空格或點（球員名）要用反引號包起來
    const fieldPath = (...segs) => segs.map(s => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(s) ? s : '`' + String(s).replace(/[\\`]/g, '\\$&') + '`')).join('.');

    window.db = { projectId: PROJECT };
    window.firebaseModules = {
        doc: (_db, coll, id) => ({ path: `${coll}/${id}` }),
        collection: (_db, coll) => ({ coll, filters: [] }),
        documentId: () => DOC_ID,
        where: (field, op, value) => ({ field, op, value }),
        fieldPath,
        select: (...fields) => ({ fields }),
        query: (c, ...parts) => {
            const sel = parts.find(p => p.fields), fields = sel ? sel.fields : c.fields;
            return { coll: c.coll, filters: [...(c.filters || []), ...parts.filter(p => !p.fields)], ...(fields ? { fields } : {}) };
        },
        getDoc: (ref) => getDoc(ref),
        getDocs: async (q) => getDocs(q),
    };
    window.isCloudEnabled = true;
})();
