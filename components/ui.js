// 共用介面元件（設計系統）：window.UI
// 風格：細線分隔的數據表（ledger）取代盒狀卡片；大數字用 font-display（Barlow Condensed），
// 標籤一律「中文 + 小字 NBA 原文」。Tailwind class 必須完整寫在這裡（CLI 掃不到字串拼接）。
//   StatCell  單一指標格（數值三態：真的 0 照常顯示／無資料「—」／不適用「—」+ tooltip）
//   Ledger    StatCell 的容器（外框上/左線 + 每格右/下線，空位不畫線）
//   PctBar    百分位色階條（紅 → 月光銀 → 綠，中線 = 聯盟中位）；只給「真的有 percentile」的資料用
//   Seg       膠囊分段切換（aria-pressed）
//   TabBar    sticky 分頁列（章節列／薪資頁／單場頁共用）＋ useTabKeys 數字鍵切分頁
//   Section   區塊（標題＋小字原文＋說明＋右側操作），Note 空狀態／提示，Chip/selectClass 篩選膠囊
//   ExpandRow 可橫捲表格的展開列（內容固定在可視寬度，手機不會跑到畫面外）
//   寫作工具  CopyBtn/citeLine/doCopy（複製引用）、Info（指標定義，讀 glossary.js；帶 cite 時小卡內含複製引用）、toast、ExportMenu/exportCSV/exportPNG（匯出）
//   DataTable 可排序表格（Synergy 式：數字右對齊等寬、首欄在手機橫捲時固定且限寬換行，避免長名稱蓋住數字）
window.UI = (function () {
    // 「切入次數 (Drives)」→ ['切入次數', 'Drives']；沒有括號就整串當中文
    const splitTitle = (title) => {
        const m = String(title || '').match(/^(.*?)\s*\(([^()]*)\)\s*$/);
        return m ? [m[1], m[2]] : [String(title || ''), null];
    };

    // 0–100 → 紅(#EF4444) / 月光銀(#C4CED2) / 綠(#12A150) 線性內插
    const RED = [239, 68, 68], SILVER = [196, 206, 210], GREEN = [18, 161, 80];
    const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
    const pctColor = (p) => {
        const v = Math.max(0, Math.min(100, p)) / 100;
        const c = v < 0.5 ? mix(RED, SILVER, v / 0.5) : mix(SILVER, GREEN, (v - 0.5) / 0.5);
        return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
    };

    const isBlank = (v) => v == null || v === '';

    // 格子數值的小數位：存檔時四捨五入過的數字會掉尾零（-14.0 → -14、54.0 → 54），和同段的 -0.4、54.7 對不齊。
    // 百分比至少一位；其餘取「本值與比較值」較多的小數位（失誤 15 vs 前值 15.7 → 15.0）。只補零、不四捨五入
    const decimalsOf = (v) => { const m = String(v).match(/\.(\d+)$/); return m ? m[1].length : 0; };
    const cellNum = (value, unit, ref, minDp = 0) => {
        if (typeof value !== 'number' || !isFinite(value)) return value;
        const dp = Math.max(minDp, unit === '%' ? 1 : 0, decimalsOf(value), typeof ref === 'number' && isFinite(ref) ? Math.min(3, decimalsOf(ref)) : 0);
        const s = value.toFixed(dp);
        return /^-0(\.0+)?$/.test(s) ? s.slice(1) : s;
    };

    // 漲跌：betterIsLarger=false 時（失誤、對手命中率…）下降才是好
    const Delta = ({ value, prevValue, unit = '', betterIsLarger = true, digits = 1 }) => {
        if (isBlank(value) || isBlank(prevValue)) return null;
        const d = +(Number(value) - Number(prevValue)).toFixed(digits);
        if (!d) return null;
        const good = (d > 0) === betterIsLarger;
        return (
            <span className={`font-mono text-[10px] tabular-nums whitespace-nowrap ${good ? 'text-[#12A150]' : 'text-[#EF4444]'}`}>
                {d > 0 ? '▲' : '▼'} {Math.abs(d).toFixed(digits)}{unit}
            </span>
        );
    };

    const PctBar = ({ value, label = 'PR' }) => {
        if (typeof value !== 'number') return null;
        const v = Math.max(0, Math.min(100, value));
        const color = pctColor(v);
        return (
            <div className="mt-2.5">
                <div className="flex justify-between font-mono text-[10px] text-slate-500" title="聯盟百分位（Percentile，0–100，越高越好；中線為聯盟中位數）">
                    <span>{label}</span>
                    <span className="tabular-nums" style={{ color }}>{v.toFixed(1)}</span>
                </div>
                <div className="relative h-[3px] mt-1 bg-white/[0.08]">
                    <div className="absolute inset-y-0 left-0" style={{ width: v + '%', background: color }}></div>
                    <div className="absolute -top-[2px] left-1/2 h-[7px] w-px bg-slate-400/50" title="聯盟中位數"></div>
                </div>
            </div>
        );
    };

    // ── 寫作工具：複製引用、指標定義 ──
    // 引用的「主體／賽季／日期」由 App 每次 render 寫入 window.CiteCtx：
    //   { subject, season, asOfSnap（快照日期）, asOfAgg（逐場重算的截至日期）, isHistory }
    // 每日快照的數字引用快照日；GameAgg 逐場重算的平均引用截至日——兩者可能不同，不可混用
    const copyText = async (text) => {
        try { await navigator.clipboard.writeText(text); return true; }
        catch (e) {
            try {   // 舊瀏覽器 / 非安全來源退回 execCommand
                const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
                document.body.appendChild(ta); ta.select(); const ok = document.execCommand('copy'); ta.remove(); return ok;
            } catch (e2) { return false; }
        }
    };
    let toastTimer = null;
    const toast = (msg) => {
        let el = document.getElementById('wl-toast');
        if (!el) {
            el = document.createElement('div'); el.id = 'wl-toast'; el.setAttribute('role', 'status');
            el.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:60;max-width:min(92vw,560px);padding:10px 16px;background:#0C1A2E;border:1px solid rgba(255,255,255,.18);color:#F8FAFC;font-size:13px;line-height:1.5;box-shadow:0 8px 24px rgba(0,0,0,.4);transition:opacity .2s;';
            document.body.appendChild(el);
        }
        el.textContent = msg; el.style.opacity = '1';
        clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.style.opacity = '0'; }, 2600);
    };
    // 組引用句：主體｜賽季｜日期或期間｜指標（原文） 數值（聯盟第N）｜資料：來源
    // rank：window.leagueRank／ptRank 回傳的 { rank, n }，有給才在數值後加名次
    // periodless：逐場重算但不跟期間的數字（身分列的全季數字），篩選中也不附期間
    const citeLine = ({ label, en, value, unit = '', gkey, asOf = 'snap', note, rank, periodless = false }) => {
        const c = window.CiteCtx || {};
        const g = (window.GLOSSARY || {})[gkey] || {};
        // 全域期間篩選中、逐場加總類（asOf agg）的數字：說明文字沒寫到期間時補上「期間（N 場）」（例「2026-11-01 至 2026-11-17（8 場）」）；
        // 期間有結束日（日期區間）就不再寫「截至」另一天
        const inPeriod = asOf === 'agg' && c.period && !periodless;
        const when = asOf === 'none' ? null : c.isHistory ? '期末快照' : (inPeriod && c.periodEnd) ? null : (asOf === 'agg' ? c.asOfAgg : c.asOfSnap);
        // 最後附上當下畫面的網址（hash 記住球員/章節/賽季/日期），日後可從引用直接回到原畫面查證
        const url = `${location.origin}${location.pathname}${location.hash}`;
        // 說明文字已寫到期間（引用寫法或畫面上的短寫法 periodLabel，如近期異動、Splits）就不重複
        const noted = (s) => !!s && String(note || '').includes(s);
        const per = inPeriod && !noted(c.period.split('（')[0]) && !noted(c.periodLabel) ? c.period : null;
        return [c.subject, c.season, per, note, when ? (c.isHistory ? when : `截至 ${when}`) : null,
            `${label}${en ? `（${en}）` : ''} ${value}${unit}${rank ? `（聯盟第${rank.rank}）` : ''}`, `資料：${g.src || 'NBA.com Stats'}`, url].filter(Boolean).join('｜');
    };
    const doCopy = async (text) => { const ok = await copyText(text); toast(ok ? `已複製：${text}` : '複製失敗，請手動選取'); };

    const CopyIcon = () => (
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="1" /><path d="M5 15V5a2 2 0 0 1 2-2h10" /></svg>
    );
    // 複製鈕：桌面滑過格子才出現、觸控裝置常駐；stopPropagation 避免觸發外層「開走勢」
    const CopyBtn = ({ text, className = '' }) => (
        <button type="button" aria-label="複製引用" title="複製引用"
            onClick={(e) => { e.stopPropagation(); doCopy(typeof text === 'function' ? text() : text); }}
            className={`inline-flex h-6 w-6 items-center justify-center text-slate-500 hover:text-[#12A150] opacity-0 group-hover/cell:opacity-100 focus:opacity-100 [@media(hover:none)]:opacity-100 ${className}`}>
            <CopyIcon />
        </button>
    );

    // 指標定義「?」：點開小卡（定義／計算／來源），點外面或 Esc 關閉
    // cite：給了就在小卡底部放「複製引用」（每格只留一個圖示，取代獨立的 CopyBtn）；
    //       該指標沒有 glossary 定義時退回單獨的 CopyBtn，引用功能不會消失
    // rank：{ rank, n, date }，有給就在小卡加一行名次說明
    // quote：回傳引用籃項目的函式（window.Quote.make 組），有給就在「複製引用」旁放「加入引用籃」；
    //        沒有 glossary 定義也照樣開小卡（只放按鈕），不讓加入引用籃的入口消失
    // history：非同步取得的補充段落（單場頁「歷史定位」）——點開小卡才呼叫一次，回傳 { title, main, sub, note } 或 null；
    //   載入結果會傳給 cite(hist)／quote(hist)，讓引用帶上名次（不需要的呼叫端忽略參數即可）
    // rankWhy：球員格子沒有名次時的原因（window.rankWhy），小卡另起一行說明
    const Info = ({ k, align = 'left', cite, rank, quote, history, rankWhy }) => {
        const g = (window.GLOSSARY || {})[k];
        const [open, setOpen] = React.useState(false);
        const [pos, setPos] = React.useState(null);
        const [hist, setHist] = React.useState(undefined);   // undefined＝未載入／載入中，null＝沒有資料
        const [histErr, setHistErr] = React.useState(false); // 讀取失敗（關掉再打開會重讀）
        const ref = React.useRef(null), popRef = React.useRef(null);
        React.useEffect(() => {
            // 關閉就清掉：同一個元件位置可能換成別的球員／場次（React 沿用實例），不能留著上一個人的結果
            if (!open) { if (hist !== undefined) setHist(undefined); if (histErr) setHistErr(false); return; }
            if (!history || hist !== undefined) return;
            let off = false;
            Promise.resolve().then(history).then(r => { if (!off) setHist(r || null); }).catch(e => { console.error('history fail', e); if (!off) setHistErr(true); });
            return () => { off = true; };
        }, [open]);
        React.useEffect(() => {
            if (!open) return;
            const off = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
            const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } };
            document.addEventListener('mousedown', off); document.addEventListener('keydown', esc, true);
            return () => { document.removeEventListener('mousedown', off); document.removeEventListener('keydown', esc, true); };
        }, [open]);
        // 小卡用 fixed 定位、夾在視窗內：absolute 往單側展開時，手機上靠邊的「?」會讓小卡超出畫面，
        // 放在可橫捲表格（overflow-x-auto）表頭裡的還會被容器裁掉。捲動／縮放時跟著按鈕重算
        React.useLayoutEffect(() => {
            if (!open) { setPos(null); return; }
            const place = () => {
                const b = ref.current && ref.current.getBoundingClientRect(), p = popRef.current;
                if (!b || !p) return;
                const W = document.documentElement.clientWidth, H = window.innerHeight, M = 8, w = p.offsetWidth, h = p.offsetHeight;
                const left = Math.max(M, Math.min(align === 'right' ? b.right - w : b.left, W - w - M));
                const below = b.bottom + 4;
                const top = below + h > H - M && b.top - 4 - h >= M ? b.top - 4 - h : below;
                setPos({ left, top });
            };
            place();
            window.addEventListener('scroll', place, true); window.addEventListener('resize', place);
            return () => { window.removeEventListener('scroll', place, true); window.removeEventListener('resize', place); };
        }, [open, align, hist]);   // hist：歷史定位載入後小卡變高，重算位置
        if (!g && !quote) return cite ? <CopyBtn text={cite} /> : null;
        const addQuote = () => {
            const r = window.Quote.add(typeof quote === 'function' ? quote(hist || null) : quote);
            toast(r.added ? `已加入引用籃（${r.total} 項）` : `引用籃裡已經有這一項（${r.total} 項）`);
        };
        const btnCls = 'inline-flex min-h-[24px] items-center gap-1.5 border border-white/15 px-2.5 text-[11px] text-slate-300 hover:border-[#12A150] hover:text-[#12A150]';
        return (
            <span ref={ref} className="relative inline-flex align-middle">
                {/* 按鈕本身 24px（觸控目標下限，檢測工具量的是按鈕框），上下負邊距抵銷多出的高度；圓圈仍是 16px。
                    左右不可用負邊距：會吃進相鄰的複製鈕／排序鈕，造成點擊範圍重疊 */}
                <button type="button" aria-label="指標定義" title={cite || quote ? '指標定義／複製引用' : undefined} aria-expanded={open} onClick={(e) => { e.stopPropagation(); setOpen(o => !o); }}
                    className="group/info -my-1 inline-flex h-6 w-6 items-center justify-center">
                    <span aria-hidden="true" className={`inline-flex h-4 w-4 items-center justify-center rounded-full border text-[9px] leading-none ${open ? 'border-[#12A150] text-[#12A150]' : 'border-white/20 text-slate-500 group-hover/info:border-white/40 group-hover/info:text-slate-200'}`}>?</span>
                </button>
                {open && (
                    <span ref={popRef} role={cite || quote ? 'dialog' : 'tooltip'} aria-label={cite || quote ? '指標定義' : undefined} onClick={(e) => e.stopPropagation()}
                        style={pos ? { left: pos.left, top: pos.top } : { left: 0, top: 0, visibility: 'hidden' }}
                        className="fixed z-40 block w-72 max-w-[calc(100vw-16px)] border border-white/15 bg-[#0C1A2E] p-3 text-left text-[12px] font-normal normal-case leading-relaxed tracking-normal text-slate-200 shadow-2xl whitespace-normal">
                        {g ? (<>
                            <span className="block">{g.def}</span>
                            {g.calc && <span className="mt-1.5 block font-mono text-[11px] text-slate-400">計算：{g.calc}</span>}
                            <span className="mt-1.5 block text-[11px] text-slate-500">來源：{g.src}</span>
                            {g.verify && <span className="mt-1.5 block text-[11px] text-amber-300/90">此定義的細節待確認</span>}
                        </>) : <span className="block text-slate-400">這個指標還沒有定義說明。</span>}
                        {history && (
                            <span className="mt-2.5 block border-t border-white/10 pt-2">
                                <span className="block font-mono text-[10px] tracking-[0.12em] text-slate-500">歷史定位{hist && hist.title ? ` · ${hist.title}` : ''}</span>
                                {histErr ? <span className="block text-[11px] text-amber-200">歷史資料讀取失敗，關掉小卡再打開會重讀</span>
                                    : hist === undefined ? <span className="block text-[11px] text-slate-500 animate-pulse">載入歷史…</span>
                                    : !hist ? <span className="block text-[11px] text-slate-500">沒有可比較的歷史資料</span>
                                    : (<>
                                        <span className="block text-[12px] font-medium text-slate-100">{hist.main}</span>
                                        {hist.sub && <span className="block text-[11px] text-slate-400">{hist.sub}</span>}
                                    </>)}
                            </span>
                        )}
                        {rank && rank.kind === 'player' ? (
                            <span className="mt-1.5 block text-[11px] text-slate-400">
                                聯盟第 {rank.rank}（{rank.n} 人）：出賽 ≥ 70% 球隊場數、每場 ≥ 15 分鐘{rank.gate ? `、${rank.gate}` : ''}的球員中排名；依 NBA 官方整季數值{rank.date ? `，快照 ${rank.date}` : ''}，同值同名次
                            </span>
                        ) : rank ? (
                            <span className="mt-1.5 block text-[11px] text-slate-400">
                                聯盟第 {rank.rank}（{rank.n} 隊）：依 NBA 官方全季數值排序{rank.date ? `，快照 ${rank.date}` : ''}；與逐場重算的數字可能差一點小數，同值同名次
                            </span>
                        ) : null}
                        {!rank && rankWhy && <span className="mt-1.5 block text-[11px] text-slate-400">{rankWhy}</span>}
                        {(cite || quote) && (
                            <span className="mt-2.5 flex flex-wrap gap-2">
                                {cite && (
                                    <button type="button" onClick={(e) => { e.stopPropagation(); setOpen(false); doCopy(typeof cite === 'function' ? cite(hist || null) : cite); }} className={btnCls}>
                                        <CopyIcon />複製引用
                                    </button>
                                )}
                                {quote && (
                                    <button type="button" onClick={(e) => { e.stopPropagation(); setOpen(false); addQuote(); }} className={btnCls}>
                                        <span aria-hidden="true">＋</span>加入引用籃
                                    </button>
                                )}
                            </span>
                        )}
                    </span>
                )}
            </span>
        );
    };

    // gkey：glossary 的 key（顯示「?」定義）；citeAsOf：'snap' 快照日 / 'agg' 截至日 / 'none'；citeNote：期間或場次等補充；
    // valueTitle：滑鼠移上去顯示的完整數值（例如縮寫金額的完整金額）
    // ── 匯出：CSV 與 PNG 專欄配圖 ──
    const slug = (s) => String(s || '').replace(/[\\/:*?"<>|\s]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
    const fileName = (title, ext) => {
        const c = window.CiteCtx || {};
        const when = c.isHistory ? '期末' : (c.asOfSnap || '');
        return ['wolves-ledger', slug(c.subject), slug(c.season), slug(title), slug(when)].filter(Boolean).join('_') + '.' + ext;
    };
    const download = (href, name) => {
        const a = document.createElement('a'); a.href = href; a.download = name;
        document.body.appendChild(a); a.click();
        setTimeout(() => { if (href.startsWith('blob:')) URL.revokeObjectURL(href); a.remove(); }, 1500);
    };
    // source：資料來源說明（預設 NBA.com；薪資頁等非 NBA.com 資料要傳自己的來源）
    const DEFAULT_SOURCE = '資料：NBA.com Stats／Synergy';
    const provenance = (title, source) => {
        const c = window.CiteCtx || {};
        return [`Wolves Ledger`, title, c.subject, c.season, c.isHistory ? '期末快照' : (c.asOfSnap ? `截至 ${c.asOfSnap}` : null), source || DEFAULT_SOURCE]
            .filter(Boolean).join('｜');
    };
    // CSV：第一列為出處說明，空一列後才是表頭；加 UTF-8 BOM 讓 Excel 正確顯示中文
    const exportCSV = ({ title, header, rows, source }) => {
        const esc = (v) => { const s = v == null ? '' : String(v); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
        const lines = [[provenance(title, source)], [], header, ...rows].map(r => r.map(esc).join(','));
        const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
        download(URL.createObjectURL(blob), fileName(title, 'csv'));
        toast(`已匯出 CSV：${title}`);
    };

    // PNG：html-to-image 只在第一次匯出時才載入（鎖定版本），平常不影響載入速度
    const H2I_SRC = 'https://cdn.jsdelivr.net/npm/html-to-image@1.11.13/dist/html-to-image.js';
    let h2iPromise = null;
    const loadH2I = () => {
        if (window.htmlToImage) return Promise.resolve();
        if (!h2iPromise) h2iPromise = new Promise((res, rej) => {
            const s = document.createElement('script'); s.src = H2I_SRC; s.onload = res;
            s.onerror = () => { h2iPromise = null; rej(new Error('圖片匯出模組載入失敗')); };
            document.head.appendChild(s);
        });
        return h2iPromise;
    };
    // 把目標節點複製到固定尺寸的配圖版面（字標＋標題＋圖＋出處），等比縮放置中後輸出 PNG。
    // 不放 NBA Logo／頭像：跨網域圖片會讓畫布無法輸出，也避免在配圖上使用官方商標
    const exportPNG = async (node, { title, ratio = '16:9', source }) => {
        if (!node) return;
        const [W, H] = ratio === '1:1' ? [1080, 1080] : [1600, 900];
        const c = window.CiteCtx || {};
        toast('正在產生圖片…');
        try {
            await loadH2I();
            // 外層 holder 負責藏到畫面外；frame 本身只用一般定位——html-to-image 會把根節點的計算後樣式一起複製，
            // 若 frame 自己是 position:fixed + 負座標，內容會被畫到圖片外，輸出整張空白（實測踩過）
            const holder = document.createElement('div');
            holder.style.cssText = 'position:fixed;left:-30000px;top:0;pointer-events:none;';
            const frame = document.createElement('div');
            frame.style.cssText = `position:relative;width:${W}px;height:${H}px;box-sizing:border-box;padding:52px 60px 40px;display:flex;flex-direction:column;background:#0A1626;color:#F8FAFC;font-family:'Noto Sans TC',system-ui,sans-serif;`;
            holder.appendChild(frame);
            const when = c.isHistory ? '期末快照' : (c.asOfSnap ? `截至 ${c.asOfSnap}` : '');
            frame.innerHTML = `
                <div style="display:flex;align-items:flex-end;justify-content:space-between;gap:24px;border-bottom:1px solid rgba(255,255,255,.15);padding-bottom:18px;">
                    <div style="min-width:0;">
                        <div style="font-family:'Barlow Condensed','Noto Sans TC',sans-serif;font-weight:700;font-size:${ratio === '1:1' ? 46 : 52}px;line-height:1.05;letter-spacing:.01em;"></div>
                        <div style="margin-top:8px;font-size:20px;color:#C4CED2;"></div>
                    </div>
                    <div style="flex:none;font-family:'Barlow Condensed',sans-serif;font-weight:700;font-size:26px;letter-spacing:.06em;text-transform:uppercase;">WOLVES <span style="color:#12A150;">LEDGER</span></div>
                </div>
                <div data-body style="position:relative;flex:1;min-height:0;margin-top:28px;"></div>
                <div style="display:flex;justify-content:space-between;gap:24px;margin-top:20px;border-top:1px solid rgba(255,255,255,.1);padding-top:14px;font-family:'JetBrains Mono',monospace;font-size:15px;color:#8A99A8;">
                    <span>資料：NBA.com Stats／Synergy</span><span></span>
                </div>`;
            // 文字一律用 textContent 寫入（標題含球員名等資料，不可當 HTML 解析）
            frame.children[0].children[0].children[0].textContent = title;
            frame.children[0].children[0].children[1].textContent = [c.subject, c.season, when].filter(Boolean).join('　·　');
            frame.children[2].children[0].textContent = source || DEFAULT_SOURCE;
            frame.children[2].children[1].textContent = `${location.host}${location.pathname}`;
            const body = frame.querySelector('[data-body]');
            const clone = node.cloneNode(true);
            // cloneNode 只複製 <canvas> 元素、不含畫面內容（投籃分布的熱區會變空白）：逐個畫過去。要在移除元素之前做，兩邊順序才對得上
            const srcCanvas = node.querySelectorAll('canvas');
            clone.querySelectorAll('canvas').forEach((cv, i) => { if (cv.width && cv.height) cv.getContext('2d').drawImage(srcCanvas[i], 0, 0); });
            // 圖片（頭像、隊徽）跨網域讀不到，留著會讓整張匯出失敗；配圖本來就不放頭像，連載入失敗時的縮寫圓圈一起拿掉
            clone.querySelectorAll('[aria-label="複製引用"],[aria-label="指標定義"],[data-export-hide],[data-face],img').forEach(el => el.remove());
            // 橫捲提示陰影（scrollHint）在靜態圖上沒有意義，匯出時還會被重複鋪滿、變成一條條直紋
            [clone, ...clone.querySelectorAll('[style*="background-attachment"]')].forEach(el => { if (el.style.backgroundAttachment) el.style.background = 'none'; });
            // 橫捲容器（手機上的寬表格）要攤開到完整寬度，否則只拍到看得見的前幾欄。node 自己或裡面的容器都可能橫捲：取超出最多的補上
            const isScroller = (el) => /auto|scroll/.test(getComputedStyle(el).overflowX);
            const srcAll = [node, ...node.querySelectorAll('*')], over = srcAll.filter(el => el.scrollWidth > el.clientWidth + 1 && isScroller(el));
            const extra = Math.max(0, ...over.map(el => el.scrollWidth - el.clientWidth));
            if (extra) [clone, ...clone.querySelectorAll('.overflow-x-auto')].forEach(el => { el.style.overflow = 'visible'; });
            clone.style.width = node.offsetWidth + extra + 'px';
            clone.style.position = 'absolute'; clone.style.left = '0'; clone.style.top = '0';
            clone.style.transformOrigin = 'top left';
            body.appendChild(clone);
            document.body.appendChild(holder);
            const bw = body.clientWidth, bh = body.clientHeight;
            const cw = clone.scrollWidth, ch = clone.scrollHeight;
            const k = Math.min(bw / cw, bh / ch, 2.2);
            clone.style.transform = `scale(${k})`;
            clone.style.left = Math.max(0, (bw - cw * k) / 2) + 'px';
            clone.style.top = Math.max(0, (bh - ch * k) / 2) + 'px';
            if (document.fonts && document.fonts.ready) await document.fonts.ready;
            const url = await window.htmlToImage.toPng(frame, { width: W, height: H, pixelRatio: 1, backgroundColor: '#0A1626' });
            holder.remove();
            download(url, fileName(title, 'png').replace('.png', `_${ratio.replace(':', 'x')}.png`));
            toast(`已匯出圖片（${ratio}）：${title}`);
        } catch (e) {
            console.error('export png failed', e);
            toast(`圖片匯出失敗：${e.message || e}`);
            document.querySelectorAll('body > div[style*="-30000px"]').forEach(el => el.remove());
        }
    };

    // 匯出選單：CSV（有 csv 時）＋ PNG 16:9 / 1:1 ＋ 純文字（有 text 時，貼臉書等不吃表格的地方）。
    // getNode 回傳要輸出成圖的 DOM 節點；text() 回傳字串，回 null 表示呼叫端自己處理（例如資料未載完）
    const ExportMenu = ({ title, getNode, csv, text, source }) => {
        const [open, setOpen] = React.useState(false);
        const ref = React.useRef(null);
        React.useEffect(() => {
            if (!open) return;
            const off = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
            document.addEventListener('mousedown', off);
            return () => document.removeEventListener('mousedown', off);
        }, [open]);
        const item = 'block w-full px-3 py-2 text-left text-[12px] text-slate-200 hover:bg-white/[0.06]';
        return (
            <span ref={ref} className="relative inline-flex" data-export-hide>
                <button type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(o => !o)}
                    className="rounded-full border border-white/15 px-3 py-1 text-xs text-slate-400 hover:border-white/30 hover:text-slate-100">匯出 ▾</button>
                {open && (
                    <span role="menu" className="absolute right-0 top-8 z-40 block w-44 border border-white/15 bg-[#0C1A2E] py-1 shadow-2xl">
                        {getNode && <button type="button" role="menuitem" className={item} onClick={() => { setOpen(false); exportPNG(getNode(), { title, ratio: '16:9', source }); }}>配圖 PNG · 16:9</button>}
                        {getNode && <button type="button" role="menuitem" className={item} onClick={() => { setOpen(false); exportPNG(getNode(), { title, ratio: '1:1', source }); }}>配圖 PNG · 1:1</button>}
                        {csv && <button type="button" role="menuitem" className={item} onClick={() => { setOpen(false); exportCSV({ title, source, ...csv() }); }}>表格 CSV（Excel）</button>}
                        {text && <button type="button" role="menuitem" className={item} onClick={async () => {
                            setOpen(false);
                            const t = text(); if (t == null) return;
                            toast(await copyText(t) ? `已複製純文字：${title}（可直接貼到臉書）` : '複製失敗，請改用 CSV 匯出');
                        }}>複製純文字（臉書）</button>}
                    </span>
                )}
            </span>
        );
    };

    // rank：window.leagueRank 回傳的 { rank, n, date }（只在全隊當季快照格），有給就在數值下方加「聯盟第N」
    // neutral：次數類（觸球、切入次數等），引用籃的 📈📉 不判好壞
    // quote：覆寫引用籃項目的欄位（例：Splits 期間比較改成 { kind: 'compare', values: [全季, 此期間] }）；null＝不提供加入引用籃
    // sample：樣本次數（如合計防守出手 N 次），有給就在數值下方加「樣本小 · N 次」（呼叫端判斷門檻；引用不帶這行）
    // signed：正值顯示「+」（vs 平常這類差值）；引用與複製也帶正負號，箭頭仍以數值計算
    // fullLabel：格子顯示縮寫標籤時的完整名稱（引用、複製用）
    // sub：數值下方的一般補充文字（灰色，如「占總得分 18.4%」；引用不帶）
    // 「≈」小框：逐場加權的近似值（與官方整季值差約 0.1～1）
    const APPROX_NOTE = '逐場加權近似';
    const ApproxMark = () => (
        <span title="逐場加權的近似值（與官方整季值差約 0.1～1，出賽少的球員差更多）" aria-label="近似值"
            className="ml-1 inline-flex shrink-0 items-center rounded-[3px] border border-amber-300/50 px-[3px] font-mono text-[10px] leading-[14px] text-amber-300">≈</span>
    );
    // approx：逐場加權的近似值（總覽期間篩選的效率類）：標籤旁標「≈」，引用加註「逐場加權近似」
    // naNote：值缺的時候在「—」下方的說明（期間篩選時沒有逐場資料的格子：「期間無逐場資料（整季 X）」），格子變淡
    const StatCell = ({ label, en, value, unit = '', prevValue, betterIsLarger = true, naReason = null, pct = null, pctLabel, gkey, citeAsOf = 'snap', citeNote, valueTitle, rank = null, neutral = false, quote, sample = null, signed = false, fullLabel, sub = null, rankWhy = null, approx = false, naNote = null, minDp = 0 }) => {
        const citeLabel = fullLabel || label;   // 格子標籤是縮寫時（手機 3 欄），引用與複製用完整名稱
        if (approx) {
            citeNote = [citeNote, APPROX_NOTE].filter(Boolean).join('，');
            quote = quote === null ? null : { ctxNote: APPROX_NOTE, ...(quote || {}) };
        }
        const isNA = naReason && isBlank(value);
        const missing = isBlank(value);
        if (missing) { rank = null; sample = null; sub = null; }
        const shown = signed && typeof value === 'number' && value > 0 ? `+${cellNum(value, unit, prevValue, minDp)}` : cellNum(value, unit, prevValue, minDp);
        const quoteFn = missing || quote === null ? undefined : () => window.Quote.make(Object.assign({
            label: citeLabel, en, gkey, values: [{ value: shown, unit }], rank: rank ? { rank: rank.rank, n: rank.n } : null,
            better: neutral ? null : (betterIsLarger ? 'high' : 'low'), asOf: citeAsOf,
        }, quote || {}));
        const dimNA = missing && !!naNote;
        return (
            <div data-m={gkey} className={`group/cell relative border-r border-b border-white/[0.08] px-3 pt-2.5 pb-3 min-w-0 ${dimNA ? 'opacity-50' : ''}`}>
                {/* 有 gkey：複製引用收進「?」小卡；沒有 gkey 才放右上角獨立複製鈕 */}
                {!gkey && !missing && (
                    <CopyBtn className="absolute right-1 top-1"
                        text={() => citeLine({ label: citeLabel, en, value: shown, unit, gkey, asOf: citeAsOf, note: citeNote, rank })} />
                )}
                {/* pr-8：右上角複製鈕佔 4–28px，標題要留到 32px 外，兩個點擊範圍才不重疊 */}
                <div className={`flex items-center text-[11px] leading-tight text-slate-300 min-w-0 ${gkey ? '' : 'pr-8'}`}>
                    {/* 手機 3 欄時每格只剩約 60px：標籤換行而不截斷（「急停三分命中率」會被切成「急停三分…」） */}
                    <span className="min-w-0 break-words">{label}</span>
                    {approx && <ApproxMark />}
                    {gkey && <Info k={gkey} rank={rank} rankWhy={missing ? null : rankWhy} quote={quoteFn} cite={missing ? undefined : () => citeLine({ label: citeLabel, en, value: shown, unit, gkey, asOf: citeAsOf, note: citeNote, rank })} />}
                </div>
                {en && <div className="font-mono text-[10px] leading-tight text-slate-500 break-words">{en}</div>}
                <div className="mt-2 flex items-baseline gap-1.5 min-w-0">
                    {isNA ? (
                        <span className="font-display text-[26px] font-semibold leading-none text-slate-600 cursor-help" title={naReason}>—</span>
                    ) : missing ? (
                        <span className="font-display text-[26px] font-semibold leading-none text-slate-600" title="此項無資料">—</span>
                    ) : (
                        <span title={valueTitle} className={`font-display text-[26px] font-semibold leading-none tabular-nums text-slate-50 ${valueTitle ? 'cursor-help' : ''}`}>
                            {shown}{unit && <span className="ml-0.5 text-[15px] font-medium text-slate-400">{unit}</span>}
                        </span>
                    )}
                    {!isNA && !missing && <span className="ml-auto"><Delta value={value} prevValue={prevValue} unit={unit} betterIsLarger={betterIsLarger} /></span>}
                </div>
                {rank && <div className={`mt-1.5 font-mono text-[11px] tabular-nums ${rank.top ? 'text-[#12A150]' : 'text-slate-400'}`}>聯盟第{rank.rank}</div>}
                {sub && <div className="mt-1.5 whitespace-nowrap text-[11px] tabular-nums text-slate-400">{sub}</div>}
                {/* 說明文字可換行（手機 3 欄時每格很窄，截斷會看不到整季值） */}
                {dimNA && <div className="mt-1.5 break-words text-[11px] leading-snug tabular-nums text-slate-400">{naNote}</div>}
                {sample != null && <div className="mt-1.5 whitespace-nowrap text-[11px] tabular-nums text-amber-300" title="樣本少，數值波動大">樣本小 · {sample} 次</div>}
                {pct != null && <PctBar value={pct} label={pctLabel} />}
            </div>
        );
    };

    // cols：完整的 grid-cols class（例 'grid-cols-2 sm:grid-cols-4'），由呼叫端依指標數決定
    const Ledger = ({ cols = 'grid-cols-2 sm:grid-cols-4', children }) => (
        <div className={`grid ${cols} border-t border-l border-white/[0.08]`}>{children}</div>
    );
    // 依指標數挑欄數：桌面選能整除的欄數（每列排滿、不留空格），手機一律 2 欄（3 個時 3 欄）
    const ledgerCols = (n) => n <= 2 ? 'grid-cols-2'
        : n === 3 ? 'grid-cols-3'
        : n % 5 === 0 ? 'grid-cols-2 sm:grid-cols-5'          // 5、10
        : n % 4 === 0 ? 'grid-cols-2 sm:grid-cols-4'          // 4、8、12
        : n % 6 === 0 ? 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-6'
        : n % 3 === 0 ? 'grid-cols-2 sm:grid-cols-3'          // 9
        : 'grid-cols-2 sm:grid-cols-4';

    // 橫捲容器的右緣陰影（純 CSS，加在 overflow-x-auto 容器的 style）：還能往右捲時右邊出現淡陰影，捲到底被 local 底色蓋掉；
    // 表格放得下時不會出現。底色要和頁面同為 #0A1626
    const scrollHint = {
        backgroundImage: 'linear-gradient(to left, #0A1626 30%, rgba(10,22,38,0)), radial-gradient(farthest-side at 100% 50%, rgba(196,206,210,0.28), rgba(196,206,210,0))',
        backgroundPosition: 'right center, right center',
        backgroundSize: '40px 100%, 16px 100%',
        backgroundRepeat: 'no-repeat',
        backgroundAttachment: 'local, scroll',
    };

    // columns: [{ key, label, en, align:'left'|'right', render(row), sortValue(row), cellClass(row) }]
    // exportTitle：給了就在表格右上加「匯出」（PNG 配圖＋CSV）；CSV 值取 c.csv(r)，否則取 r[c.key] 原始值
    // stackFirst：手機（< sm）把第一欄移到該列上方獨占一行、數字欄收窄，給第一欄很長的表（五人陣容）——否則名字在窄欄折成好幾行、右側欄位被擠到畫面外
    // limit：先排序全部列、只顯示前 limit 列，底下「顯示全部 N 列」（組合頁、總覽五人陣容）；匯出 CSV 一律是全部列。unit：按鈕上的量詞
    // exportAll：匯出配圖前先展開成全部列（列數少的表用；組合頁幾百組不可用，圖會長到不能看）
    // exportSource：匯出的資料來源說明（預設 NBA.com）
    // ── 官方大頭貼（2026-12-19 起全站一律用這裡，不在各檔自己寫 <img>）──
    // 來源 cdn.nba.com 的 260x190（每張約 15 KB、瀏覽器快取 12 小時；查不到人時 NBA 回通用剪影，不算錯誤）。
    // 44px 以下一律圓形；shape="rect" 只給比較頁的大球員卡（保留肩膀）。載入失敗（CDN 掛掉）顯示姓名縮寫圓圈，不留空白。
    // 名字一定要另外寫在旁邊（不只放照片）：這裡 alt=""、aria-hidden。eager：頁首那一張馬上載，其他捲到才載
    const FACE_SIZE = {   // Tailwind class 寫完整，不可拼接
        xs: 'h-5 w-5 text-[8px]',              // 20px：選擇鈕、摘要格的重疊頭像
        sm: 'h-6 w-6 text-[9px]',              // 24px：表格裡的重疊頭像
        md: 'h-7 w-7 text-[10px]',             // 28px：名單列、手機組合卡片
        lg: 'h-[34px] w-[34px] text-[11px]',   // 34px：清單（本場領先）、五人小卡
        xl: 'h-12 w-12 text-[14px]',           // 48px：身分列
    };
    const headshotUrl = (id) => `https://cdn.nba.com/headshots/nba/latest/260x190/${id || 0}.png`;
    const initialsOf = (name) => {
        const parts = String(name || '').replace(/\./g, ' ').split(/\s+/).filter(p => p && !/^(Jr|Sr|II|III|IV)$/i.test(p));
        return ((parts[0] || '')[0] || '') + ((parts.length > 1 ? parts[parts.length - 1] : '')[0] || '');
    };
    const Face = ({ id, name, size = 'sm', shape = 'circle', className = '', eager = false, hi = false }) => {
        const [bad, setBad] = React.useState(false);
        React.useEffect(() => { setBad(false); }, [id]);
        const round = shape === 'rect' ? 'rounded' : 'rounded-full';
        const box = `${shape === 'rect' ? '' : FACE_SIZE[size] || FACE_SIZE.sm} ${className} shrink-0 ${round} bg-white/[0.06] ${hi ? 'ring-2 ring-[#12A150]' : ''}`;
        if (bad || !id) return (
            <span data-face aria-hidden="true" className={`${box} inline-flex items-center justify-center font-medium uppercase text-slate-400`}>{initialsOf(name)}</span>
        );
        return <img data-face src={headshotUrl(id)} alt="" aria-hidden="true" loading={eager ? 'eager' : 'lazy'} decoding="async"
            onError={() => setBad(true)} className={`${box} object-cover object-top`} />;
    };
    // 重疊的一排頭像（二人／三人組合、摘要格）：後一張往左疊、外框用底色隔開
    const FaceStack = ({ ids, names = {}, size = 'sm', hi = [] }) => (
        <span data-face className="inline-flex shrink-0 items-center" aria-hidden="true">
            {ids.map((id, i) => (
                <span key={id} className={`inline-flex rounded-full ring-2 ring-[#0A1626] ${i ? (size === 'xs' ? '-ml-1.5' : '-ml-2') : ''}`}>
                    <Face id={id} name={names[id]} size={size} hi={hi.includes(id)} />
                </span>
            ))}
        </span>
    );
    // 頭像在上、名字在下的小卡（五人組合、手機組合卡片）。fill：在卡片裡每人占 20% 寬（二／三／五人都對齊在同樣位置）
    const FaceTiles = ({ ids, names = {}, hi = [], fill = false, size = 'lg' }) => (
        <div className={`flex items-start ${fill ? 'w-full' : 'gap-0.5'}`}>
            {ids.map(id => (
                <div key={id} className={`flex min-w-0 flex-col items-center gap-[3px] ${fill ? 'w-1/5' : 'w-[68px] shrink-0'}`}>
                    <Face id={id} name={names[id]} size={size} hi={hi.includes(id)} />
                    <span className={`max-w-full whitespace-nowrap text-[10.5px] leading-tight max-sm:text-[10px] ${hi.includes(id) ? 'font-medium text-slate-50' : 'text-slate-300'}`}>{names[id] || id}</span>
                </div>
            ))}
        </div>
    );

    // 展開／收合一段內容的整列按鈕（長表格先列前幾名、總覽單場數據）。children＝收合時的字，展開後固定寫「收合」
    const MoreBtn = ({ open, onClick, children, className = 'mt-2' }) => (
        <button type="button" aria-expanded={!!open} onClick={onClick} data-export-hide
            className={`block min-h-[36px] w-full border border-white/[0.12] px-3 text-center text-[12.5px] text-slate-300 hover:border-white/30 hover:text-slate-50 ${className}`}>
            {open ? '收合 ▴' : <>{children} ▾</>}
        </button>
    );

    // mobileCard：給了就在手機（< sm）改成一列一張卡片（數字旁直接標名稱，不靠表頭對欄），桌機照舊是表格。
    //   mobileSort：手機排序鈕 [{ key（欄位 key）, label, dir: 'asc'|'desc' }]；手機沒有表頭可點，所以另給。
    //   排序、limit「顯示全部」、匯出都和表格共用同一份狀態
    const DataTable = ({ columns, rows, initialSort = null, rowKey = (r, i) => i, caption, exportTitle, exportSource, stackFirst = false, limit = 0, unit = '列', exportAll = false, mobileCard = null, mobileSort = null }) => {
        const [sort, setSort] = React.useState(initialSort);   // { key, dir: 'asc'|'desc' }
        const cardRef = React.useRef(null);
        const [showAll, setShowAll] = React.useState(false);
        const wrapRef = React.useRef(null);
        const colOf = (k) => columns.find(c => c.key === k);
        const sorted = React.useMemo(() => {
            if (!sort) return rows;
            const c = colOf(sort.key); if (!c) return rows;
            const get = c.sortValue || (r => r[c.key]);
            const sign = sort.dir === 'asc' ? 1 : -1;
            return rows.slice().sort((a, b) => {
                const x = get(a), y = get(b);
                if (isBlank(x) && isBlank(y)) return 0;
                if (isBlank(x)) return 1;            // 無資料一律排最後
                if (isBlank(y)) return -1;
                return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))) * sign;
            });
        }, [rows, sort]);
        const toggle = (k) => setSort(s => (s && s.key === k)
            ? { key: k, dir: s.dir === 'desc' ? 'asc' : 'desc' }
            : { key: k, dir: colOf(k).align === 'left' ? 'asc' : 'desc' });
        const csv = () => ({
            header: columns.map(c => c.en ? `${c.label} ${c.en}` : c.label),
            rows: sorted.map(r => columns.map(c => c.csv ? c.csv(r) : (typeof r[c.key] === 'number' || typeof r[c.key] === 'string' ? r[c.key] : ''))),
        });
        const shown = limit && !showAll ? sorted.slice(0, limit) : sorted;
        // 匯出圖片：手機上表格是隱藏的，改拍卡片清單
        const exportNode = () => {
            if (exportAll && limit && !showAll) window.ReactDOM.flushSync(() => setShowAll(true));
            return wrapRef.current && wrapRef.current.offsetParent !== null ? wrapRef.current : cardRef.current || wrapRef.current;
        };
        return (
            <div>
            {exportTitle && (
                <div className="mb-2 flex justify-end"><ExportMenu title={exportTitle} getNode={exportNode} csv={csv} source={exportSource} /></div>
            )}
            {mobileCard && (
                <div className="sm:hidden">
                    {mobileSort && (
                        <div className="mb-2 flex items-center gap-2">
                            <span className="shrink-0 text-[12px] text-slate-500">排序</span>
                            <Seg size="sm" ariaLabel="排序" value={sort ? sort.key : ''} options={mobileSort.map(o => ({ value: o.key, label: o.label }))}
                                onChange={(k) => setSort({ key: k, dir: (mobileSort.find(o => o.key === k) || {}).dir || 'desc' })} />
                        </div>
                    )}
                    <ul ref={cardRef} className="grid gap-1.5" aria-label={caption}>
                        {shown.map((r, i) => <li key={rowKey(r, i)}>{mobileCard(r, i)}</li>)}
                    </ul>
                </div>
            )}
            <div ref={wrapRef} className={`overflow-x-auto border-t border-white/[0.08] ${mobileCard ? 'max-sm:hidden' : ''}`} style={scrollHint}>
                <table className="w-full text-sm border-collapse">
                    {caption && <caption className="sr-only">{caption}</caption>}
                    <thead>
                        <tr className="border-b border-white/15">
                            {columns.map((c, ci) => {
                                const active = sort && sort.key === c.key;
                                return (
                                    <th key={c.key} scope="col"
                                        aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                                        className={`px-3 py-2 font-normal whitespace-nowrap align-bottom ${c.align === 'left' ? 'text-left' : 'text-right'} ${ci === 0 ? (stackFirst ? 'max-sm:hidden' : 'max-sm:sticky max-sm:left-0 max-sm:z-[1] max-sm:bg-[#0A1626]') : (stackFirst ? 'max-sm:px-1.5' : '')}`}>
                                        {/* 「?」一律跟在標題右邊：放左邊時看起來像屬於前一欄，橫捲切到欄位時還會孤零零露出一顆 */}
                                        <span className="inline-flex items-start gap-0.5">
                                            <button onClick={() => toggle(c.key)}
                                                className={`inline-flex min-h-[24px] min-w-[24px] flex-col ${c.align === 'left' ? 'items-start' : 'items-end'} gap-0.5 hover:text-slate-100 ${active ? 'text-slate-100' : 'text-slate-400'}`}>
                                                <span className="text-[11px]">{c.label}{active && <span className="ml-1 text-[#12A150]">{sort.dir === 'asc' ? '↑' : '↓'}</span>}</span>
                                                {c.en && <span className="font-mono text-[10px] text-slate-500">{c.en}</span>}
                                            </button>
                                            {c.gkey && <Info k={c.gkey} align={ci === columns.length - 1 ? 'right' : 'left'} />}
                                        </span>
                                    </th>
                                );
                            })}
                        </tr>
                    </thead>
                    <tbody>
                        {shown.map((r, i) => {
                            // 條紋用列序（stackFirst 時一筆資料是兩個 <tr>，odd: 會錯位）
                            const zebra = i % 2 === 0 ? 'bg-white/[0.015]' : '';
                            const cellOf = (c) => (<>
                                {c.render ? c.render(r) : (isBlank(r[c.key]) ? '—' : r[c.key])}
                                {c.after && <span className="ml-1 inline-flex items-center align-middle">{c.after(r)}</span>}
                            </>);
                            return (
                            <React.Fragment key={rowKey(r, i)}>
                            {stackFirst && (
                                <tr className={`sm:hidden ${zebra}`}>
                                    <td colSpan={columns.length - 1} className={`px-1.5 pt-2.5 pb-0.5 text-left text-[13px] leading-snug text-slate-100 ${columns[0].cellClass ? columns[0].cellClass(r) : ''}`}>
                                        {cellOf(columns[0])}
                                    </td>
                                </tr>
                            )}
                            <tr className={`border-b border-white/[0.06] hover:bg-white/[0.04] ${zebra}`}>
                                {columns.map((c, ci) => (
                                    <td key={c.key}
                                        className={`px-3 py-2 whitespace-nowrap ${c.align === 'left' ? 'text-left text-slate-200' : 'text-right font-mono tabular-nums text-slate-200'} ${ci === 0 ? (stackFirst ? 'max-sm:hidden' : 'max-sm:sticky max-sm:left-0 max-sm:bg-[#0A1626] max-sm:whitespace-normal max-sm:min-w-[7.5rem] max-sm:max-w-[9.5rem] max-sm:text-[13px] max-sm:leading-snug') : (stackFirst ? 'max-sm:px-1.5 max-sm:pt-1' : '')} ${c.cellClass ? c.cellClass(r) : ''}`}>
                                        {cellOf(c)}
                                    </td>
                                ))}
                            </tr>
                            </React.Fragment>
                            );
                        })}
                    </tbody>
                </table>
            </div>
            {limit > 0 && sorted.length > limit && (
                <MoreBtn open={showAll} onClick={() => setShowAll(v => !v)}>{`顯示全部 ${sorted.length} ${unit}`}</MoreBtn>
            )}
            </div>
        );
    };

    // 攻守切換的選項（章節列、跨季、總覽的雷達／單場面板共用同一組字與顏色）
    const SIDE_OPTIONS = [
        { value: 'offensive', label: '進攻端', activeClass: 'bg-[#12A150] text-[#0A1626] font-medium' },
        { value: 'defensive', label: '防守端', activeClass: 'bg-[#EF4444] text-[#0A1626] font-medium' },
    ];
    // 膠囊分段切換。options: [{ value, label, icon?, activeClass? }]；activeClass 讓攻（綠）/守（紅）各自上色
    const Seg = ({ options, value, onChange, ariaLabel, size = 'md' }) => (
        <div role="group" aria-label={ariaLabel} className="inline-flex shrink-0 rounded-full border border-white/15 p-[3px]">
            {options.map(o => {
                const on = o.value === value;
                return (
                    <button key={o.value} type="button" aria-pressed={on} onClick={() => onChange(o.value)}
                        disabled={!!o.disabled} title={o.title}
                        className={`inline-flex items-center gap-1.5 rounded-full whitespace-nowrap transition-colors ${size === 'sm' ? 'px-3 py-1 text-xs' : 'px-3.5 py-1.5 text-[13px]'} ${on ? (o.activeClass || 'bg-[#C4CED2] text-[#0A1626] font-medium') : o.disabled ? 'cursor-not-allowed text-slate-600' : 'text-slate-400 hover:text-slate-100'}`}>
                        {o.icon}{o.label}
                    </button>
                );
            })}
        </div>
    );

    // 分頁列（捲動時固定在頂端）：主畫面章節列、薪資頁、單場頁共用。tabs: [{ key, label }]
    // numbered：分頁前標 01 02…（＝數字快捷鍵，手機無鍵盤隱藏）；right：右側附加控制項（攻守切換、賽季選單）
    // bleed：放在 <main> 內時用負邊距撐滿版寬；不帶時自己置中（章節列在 main 外）
    // below：分頁列底下、同在吸頂範圍內的內容（章節列的期間面板與手機篩選提示）
    const TabBar = ({ tabs, value, onChange, ariaLabel, left, right, numbered, bleed, below, className = '' }) => {
        // 手機上分頁放不下時：右緣漸層＋「›」按鈕提示還有分頁（例：主畫面章節列只露出前四章，Playtype／跨季要往右滑）
        const scroller = React.useRef(null);
        const [more, setMore] = React.useState(false);
        React.useEffect(() => {
            const el = scroller.current; if (!el) return;
            const check = () => setMore(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
            check();
            el.addEventListener('scroll', check, { passive: true }); window.addEventListener('resize', check);
            return () => { el.removeEventListener('scroll', check); window.removeEventListener('resize', check); };
        }, [tabs.length]);
        // 選中的分頁捲進可視範圍（數字鍵或網址直接切到後面的章節時）
        React.useEffect(() => {
            const el = scroller.current; const on = el && el.querySelector('[aria-current="page"]');
            if (on && el.scrollWidth > el.clientWidth) on.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }, [value]);
        const row = (
            <div className="flex items-center gap-3">
                {left}
                <div className="relative flex min-w-0 flex-1 items-center">
                <div ref={scroller} className={`flex min-w-0 flex-1 items-center overflow-x-auto [scrollbar-width:none] ${more ? '[mask-image:linear-gradient(to_right,#000_75%,transparent)]' : ''}`}>
                    {tabs.map((t, i) => {
                        const on = value === t.key;
                        return (
                            <button key={t.key} type="button" onClick={() => onChange(t.key)} aria-current={on ? 'page' : undefined}
                                title={numbered ? `快捷鍵 ${i + 1}` : undefined}
                                className={`flex shrink-0 items-baseline gap-1.5 border-b-2 px-2.5 sm:px-3 py-3 text-[14px] transition-colors ${on ? 'border-[#12A150] text-slate-50 font-medium' : 'border-transparent text-slate-400 hover:text-slate-100'}`}>
                                {numbered && <span className={`hidden sm:inline font-mono text-[10px] ${on ? 'text-[#12A150]' : 'text-slate-600'}`}>{String(i + 1).padStart(2, '0')}</span>}
                                {t.label}
                            </button>
                        );
                    })}
                </div>
                {more && (
                    <button type="button" aria-label="看更多分頁" onClick={() => scroller.current && scroller.current.scrollBy({ left: 120, behavior: 'smooth' })}
                        className="absolute right-0 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-[#0A1626] text-[15px] leading-none text-slate-300 hover:text-slate-50">›</button>
                )}
                </div>
                {right}
            </div>
        );
        return bleed ? (
            <nav aria-label={ariaLabel} className={`sticky top-0 z-20 -mx-4 border-b border-white/10 bg-[#0A1626]/85 px-4 backdrop-blur-md md:-mx-6 md:px-6 ${className}`}>{row}{below}</nav>
        ) : (
            <nav aria-label={ariaLabel} className={`sticky top-0 z-20 border-b border-white/10 bg-[#0A1626]/85 backdrop-blur-md ${className}`}>
                <div className="max-w-7xl mx-auto px-4 md:px-6">{row}{below}</div>
            </nav>
        );
    };
    // 數字鍵 1…N 切 TabBar 分頁（獨立整頁用；主畫面章節由 App 的全域 keydown 處理）。輸入框聚焦、按修飾鍵時不攔截
    // keys：分頁 key 陣列，或按鍵當下才取值的函式（分頁清單要等資料載入才知道、hook 又得在提早 return 之前呼叫時用）
    const useTabKeys = (keys, onChange) => {
        const ref = React.useRef();
        ref.current = { keys, onChange };
        React.useEffect(() => {
            const onKey = (e) => {
                const el = e.target || {};
                if (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName || '') || el.isContentEditable) return;
                if (e.metaKey || e.ctrlKey || e.altKey) return;
                const { keys: k, onChange: fn } = ref.current;
                const n = parseInt(e.key, 10), ks = typeof k === 'function' ? k() : k;
                if (n >= 1 && n <= ks.length) fn(ks[n - 1]);
            };
            window.addEventListener('keydown', onKey);
            return () => window.removeEventListener('keydown', onKey);
        }, []);
    };

    // 區塊：取代舊的「左色條大框」。accent 保留原本色條語意（攻綠/守紅/Clutch 琥珀/結構藍），縮成標題前的小色標
    const ACCENT = { green: 'bg-[#12A150]', red: 'bg-[#EF4444]', blue: 'bg-[#236192]', amber: 'bg-amber-400', silver: 'bg-[#C4CED2]' };
    // jump：出現在「跳到區塊」按鈕列的短名稱（JumpBar.js，目前只有總覽有那一列）；同一頁不可重複
    const Section = ({ title, en, sub, right, accent, children, className = '', jump, sec }) => (
        <section className={className} data-jump={jump} data-sec={sec || jump}>
            <header className="mb-4 flex flex-wrap items-end justify-between gap-x-4 gap-y-2 border-b border-white/15 pb-2.5">
                <div className="min-w-0">
                    <h2 className="flex items-baseline gap-2 text-[20px] font-bold leading-tight text-slate-50">
                        {accent && <span className={`inline-block h-3.5 w-1 shrink-0 ${ACCENT[accent] || ACCENT.silver}`} aria-hidden="true"></span>}
                        {/* min-w-0：標題可縮（傳入 truncate 的節點時才會截斷；一般字串照常換行） */}
                        <span className="min-w-0">{title}</span>
                        {en && <span className="font-mono text-[11px] font-normal text-slate-500">{en}</span>}
                    </h2>
                    {sub && <p className="mt-1 text-[12px] leading-relaxed text-slate-400">{sub}</p>}
                </div>
                {/* max-w-full：右側操作比手機版寬還長時在自己框內換行，不把整頁撐出橫向捲動 */}
                {right && <div className="flex max-w-full shrink-0 flex-wrap items-center gap-2">{right}</div>}
            </header>
            {children}
        </section>
    );
    // 跟不上全域期間篩選的區塊（整季快照：效率、Clutch、陣容、On/Off、Playtype 百分位、受助攻、防守 Box…）：
    // on＝篩選生效時變淡、去飽和、標「整季數據 · 篩選時停用」，而且完全不能點（inert：滑鼠、觸控、鍵盤 Tab 都進不去）。
    // 不可默默顯示沒篩選的數字；沒生效時原樣輸出。新增區塊時：資料來自逐場 bundle／逐球 → 吃期間；來自整季快照 → 包這個
    const Locked = ({ on, children, label = '整季數據 · 篩選時停用' }) => {
        const ref = React.useRef(null);
        // React 18 不認得 inert 屬性，直接設在 DOM 上
        React.useLayoutEffect(() => {
            const el = ref.current; if (!el) return;
            if (on) el.setAttribute('inert', ''); else el.removeAttribute('inert');
        }, [on]);
        if (!on) return children;
        return (
            <div aria-disabled="true">
                <div className="mb-1.5 flex justify-end">
                    <span className="whitespace-nowrap rounded-full border border-white/15 px-2.5 py-0.5 text-[11px] text-slate-400">{label}</span>
                </div>
                <div ref={ref} className="pointer-events-none select-none opacity-[.45] saturate-[.35]">{children}</div>
            </div>
        );
    };
    // 空狀態／提示（取代各處 bg-slate-800/50 圓角提示框）
    const Note = ({ children, tone = 'muted' }) => (
        <div className={`border px-4 py-3 text-sm ${tone === 'warn' ? 'border-amber-500/30 bg-amber-500/[0.06] text-amber-200' : 'border-white/10 bg-white/[0.02] text-slate-400'}`}>{children}</div>
    );

    // 按重試會另外送出 wt-retry：同一次斷線常連賽程、出賽、搭檔等附屬資料一起失敗，讀它們的 effect 把 useRetryTick()
    // 放進相依清單就會一起補讀（讀到過的有記憶體快取，不會多花讀取次數）
    // 讀取失敗（和「沒有資料」分開說）＋重試。err：Error 物件或代碼字串；onRetry：重讀的函式，或 true＝讀取處已用 useRetryTick()；children：補充說明（例如畫面上剩下的是什麼）
    window.useRetryTick = () => {
        const [n, setN] = React.useState(0);
        React.useEffect(() => {
            const f = () => setN(x => x + 1);
            window.addEventListener('wt-retry', f);
            return () => window.removeEventListener('wt-retry', f);
        }, []);
        return n;
    };
    const LoadFail = ({ what = '資料', err, onRetry, children }) => {
        const code = err && typeof err === 'object' ? (err.code || err.message || '') : String(err || '');
        return (
            <Note tone="warn">
                <span role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <span>{code === 'permission-denied' ? `${what}讀取被拒（安全規則）` : `${what}讀取失敗，可能是連線中斷`}{children}</span>
                    {onRetry && <button type="button" onClick={() => { if (onRetry !== true) onRetry(); window.dispatchEvent(new Event('wt-retry')); }} className="min-h-[24px] rounded-full border border-amber-400/50 px-3 py-1 text-xs text-amber-200 hover:bg-amber-400/10">重試</button>}
                </span>
            </Note>
        );
    };

    // 篩選膠囊（期間篩選列等）與同風格下拉
    const Chip = ({ active, onClick, children, title }) => (
        <button type="button" aria-pressed={!!active} onClick={onClick} title={title}
            className={`shrink-0 rounded-full border px-3 py-1 text-xs whitespace-nowrap transition-colors ${active ? 'border-[#12A150] bg-[#12A150]/10 text-slate-50' : 'border-white/15 text-slate-400 hover:border-white/30 hover:text-slate-100'}`}>
            {children}
        </button>
    );
    const selectClass = (active) => `shrink-0 rounded-full border bg-[#0A1626] px-3 py-1 text-xs focus:outline-none focus:border-[#12A150] ${active ? 'border-[#12A150] text-slate-50' : 'border-white/15 text-slate-400'}`;

    // 可橫捲表格裡的展開列（td colSpan）：內容寬度會跟著整張表攤開，手機上數值落到畫面外。
    // 改成黏在捲動容器左緣、寬度＝可視寬度（容器變寬時跟著量）
    const ExpandRow = ({ colSpan, className = '', children }) => {
        const ref = React.useRef(null);
        const [w, setW] = React.useState(null);
        React.useLayoutEffect(() => {
            let sc = ref.current && ref.current.parentElement;
            while (sc && !/(auto|scroll)/.test(getComputedStyle(sc).overflowX)) sc = sc.parentElement;
            if (!sc) return;
            const update = () => setW(sc.clientWidth);
            update();
            if (!window.ResizeObserver) return;
            const ro = new ResizeObserver(update);
            ro.observe(sc);
            return () => ro.disconnect();
        }, []);
        return (
            <tr><td colSpan={colSpan} className={`p-0 ${className}`}>
                <div ref={ref} className="sticky left-0" style={w ? { width: w } : undefined}>{children}</div>
            </td></tr>
        );
    };

    // 錯誤邊界：單一畫面或章節資料異常時不致整站黑屏，可重試或回主畫面；resetKey 切換畫面時自動復原
    const BaseComponent = (React.Component && React.Component.prototype) ? React.Component : class { constructor(p) { this.props = p; } };
    class ErrorBoundary extends BaseComponent {
        constructor(props) { super(props); this.state = { err: null }; }
        static getDerivedStateFromError(err) { return { err }; }
        componentDidCatch(err, info) { console.error('[ErrorBoundary]', err, info && info.componentStack); }
        componentDidUpdate(prevProps) {
            if (this.state.err && prevProps.resetKey !== this.props.resetKey) this.setState({ err: null });
        }
        render() {
            const { err } = this.state;
            if (!err) return this.props.children;
            return (
                <div role="alert" className="my-6 border border-[#EF4444]/40 bg-[#EF4444]/[0.06] p-5 text-sm">
                    <p className="font-bold text-[#EF4444]">這個區塊發生預期外的顯示錯誤</p>
                    <p className="mt-1.5 font-mono text-[12px] text-slate-300 break-words">{String(err && err.message ? err.message : err)}</p>
                    <div className="mt-4 flex flex-wrap gap-2">
                        <button type="button" onClick={() => this.setState({ err: null })}
                            className="rounded-full border border-white/20 px-3.5 py-1 text-xs text-slate-200 hover:border-white/40 hover:text-white">重試</button>
                        {this.props.onReset && (
                            <button type="button" onClick={() => { this.setState({ err: null }); this.props.onReset(); }}
                                className="rounded-full border border-[#12A150]/60 px-3.5 py-1 text-xs text-[#12A150] hover:bg-[#12A150]/10">回主畫面</button>
                        )}
                    </div>
                </div>
            );
        }
    }

    return { splitTitle, pctColor, cellNum, Delta, PctBar, StatCell, Ledger, ledgerCols, DataTable, MoreBtn, Face, FaceStack, FaceTiles, headshotUrl, Seg, SIDE_OPTIONS, ApproxMark, APPROX_NOTE, TabBar, useTabKeys, Section, Locked, Note, LoadFail, Chip, selectClass, ExpandRow, ErrorBoundary, copyText, toast, citeLine, doCopy, CopyBtn, Info, exportCSV, exportPNG, ExportMenu, scrollHint };
})();
