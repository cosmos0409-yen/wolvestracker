// 「跳到區塊」按鈕列（2026-12-23 起，總覽用）：掛在章節列底下、一起吸頂；點了捲到那一塊，捲動時標出目前看到哪一塊
// 清單從畫面上讀（UI.Section 的 jump 屬性 → data-jump）：各區塊要不要顯示由各元件自己決定（有的資料晚到、有的整塊隱藏），
// 不在這裡另外維護一份名單。新區塊要進清單 → 給 UI.Section 加 jump="兩三個字"；同一頁不可重複
(function () {
    const GAP = 16;   // 捲到定位後，標題與章節列之間留的空隙

    // tops：各區塊頂端離畫面頂端的距離；line：章節列下緣再往下一點；atEnd：已捲到頁尾（最後幾塊太短、頂不到上緣）→ 最後一塊
    const activeIndex = (tops, line, atEnd) => {
        if (atEnd && tops.length) return tops.length - 1;
        let k = -1;
        tops.forEach((t, i) => { if (t <= line) k = i; });
        return k;
    };

    const JumpBar = () => {
        const bar = React.useRef(null);
        const picked = React.useRef(null);   // 剛點的那一塊：頁尾幾塊捲不到頂，照點的標，等使用者自己再捲才改回依位置判斷
        const [labels, setLabels] = React.useState([]);
        const [on, setOn] = React.useState('');
        const [more, setMore] = React.useState(false);
        const nodes = () => [...document.querySelectorAll('main [data-jump]')];
        const navOf = () => bar.current && bar.current.closest('nav');

        React.useEffect(() => {
            const main = document.querySelector('main');
            if (!main) return;
            let raf = 0;
            const update = () => {
                raf = 0;
                const nav = navOf(); if (!nav) return;
                const ns = nodes(), names = ns.map(n => n.dataset.jump);
                setLabels(old => (old.join('|') === names.join('|') ? old : names));
                if (picked.current && Math.abs(window.scrollY - picked.current.y) < 2 && names.includes(picked.current.name)) { setOn(picked.current.name); return; }
                picked.current = null;
                const atEnd = window.scrollY > 0 && window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
                setOn(names[activeIndex(ns.map(n => n.getBoundingClientRect().top), nav.offsetHeight + GAP + 24, atEnd)] || '');
            };
            const queue = () => { if (!raf) raf = requestAnimationFrame(update); };
            queue();
            window.addEventListener('scroll', queue, { passive: true });
            window.addEventListener('resize', queue);
            const mo = window.MutationObserver ? new MutationObserver(queue) : null;
            if (mo) mo.observe(main, { childList: true, subtree: true });
            return () => {
                if (raf) cancelAnimationFrame(raf);
                window.removeEventListener('scroll', queue); window.removeEventListener('resize', queue);
                if (mo) mo.disconnect();
            };
        }, []);

        // 目前這一塊的按鈕捲進可視範圍（只動按鈕列自己，不動整頁）；右邊還有按鈕時右緣變淡
        React.useEffect(() => {
            const el = bar.current; if (!el) return;
            const b = el.querySelector('[aria-current]');
            if (b) el.scrollLeft = b.offsetLeft - (el.clientWidth - b.offsetWidth) / 2;
            const check = () => setMore(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
            check();
            el.addEventListener('scroll', check, { passive: true }); window.addEventListener('resize', check);
            return () => { el.removeEventListener('scroll', check); window.removeEventListener('resize', check); };
        }, [on, labels]);

        const go = (name) => {
            const n = nodes().find(x => x.dataset.jump === name), nav = navOf();
            if (!n || !nav) return;
            window.scrollTo(0, n.getBoundingClientRect().top + window.scrollY - nav.offsetHeight - GAP);
            picked.current = { name, y: window.scrollY };
            setOn(name);
        };
        return (
            <div ref={bar} role="group" aria-label="跳到區塊"
                className={`relative flex min-h-[31px] gap-1 overflow-x-auto whitespace-nowrap pb-[7px] [scrollbar-width:none] ${more ? '[mask-image:linear-gradient(to_right,#000_85%,transparent)]' : ''}`}>
                {labels.map(l => (
                    <button key={l} type="button" onClick={() => go(l)} aria-current={on === l ? 'location' : undefined}
                        className={`min-h-[24px] shrink-0 rounded-full px-2.5 text-[12px] transition-colors ${on === l ? 'bg-[#C4CED2]/[0.16] text-slate-50' : 'text-slate-400 hover:text-slate-100'}`}>{l}</button>
                ))}
            </div>
        );
    };
    JumpBar.activeIndex = activeIndex;
    window.JumpBar = JumpBar;
})();
