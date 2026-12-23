"""
前端打包：把 components/ 依依賴順序合併 → esbuild 預先編譯 JSX → Tailwind 產生 CSS。
產物：
    dist/components-bundle.js（＋ .map）  瀏覽器直接執行的一般 JS（不再於瀏覽器內跑 Babel）
    dist/app.css                           只含實際用到的 Tailwind class（取代 Tailwind CDN）＋字型宣告
    dist/fonts/*.woff2                     只含站上會出現的字（scripts/build_fonts.mjs；用字沒變就沿用）
    dist/react.js                          React＋ReactDOM 正式版（取自 node_modules，不再連 unpkg）

用法：
    npm ci                      # 新電腦第一次（依 package-lock.json 安裝鎖定版本的 esbuild / tailwindcss / react / subset-font）
    python scripts/bundle.py

為何合併成單一檔：元件以 window.* 互相引用、共用同一個 script scope，順序即依賴順序（見 ORDER）。

快取版本號：GitHub Pages 對所有檔案回 Cache-Control: max-age=600，
使用者可能拿到「新 index.html + 快取裡的舊 bundle / css」。因此每次打包都把產物內容雜湊
寫進 index.html 的網址（components-bundle.js?v=xxxxxxxx、app.css?v=xxxxxxxx），內容一變網址就變，瀏覽器必抓新檔。
"""

import hashlib
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
COMPONENTS_DIR = ROOT / "components"
DIST_DIR = ROOT / "dist"
OUT_JS = DIST_DIR / "components-bundle.js"
OUT_CSS = DIST_DIR / "app.css"
OUT_REACT = DIST_DIR / "react.js"
FONT_MANIFEST = DIST_DIR / "fonts" / "manifest.json"
FONT_SCRIPT = ROOT / "scripts" / "build_fonts.mjs"
CSS_SRC = ROOT / "styles" / "app.css"
TW_CONFIG = ROOT / "tailwind.config.js"
INDEX_HTML = ROOT / "index.html"
ESBUILD = ROOT / "node_modules" / "esbuild" / "bin" / "esbuild"
BUILD_DIR = ROOT / ".build"   # 合併後、編譯前的 JSX 暫存（不進版控）
CONCAT_SRC = BUILD_DIR / "components-bundle.jsx"
TAILWIND = ROOT / "node_modules" / "tailwindcss" / "lib" / "cli.js"
# 順序不可換：react-dom 執行時要用到 window.React
REACT_UMD = [ROOT / "node_modules" / n / "umd" / f"{n}.production.min.js" for n in ("react", "react-dom")]

# 依依賴順序排列（上層被下層引用）
ORDER = [
    "firestoreLite.js",   # 建立 window.db／firebaseModules／isCloudEnabled，要在所有元件之前
    "Icons.js",
    "cache.js",
    "ui.js",
    "quoteFormat.js",
    "QuoteBasket.js",
    "glossary.js",
    "constants.js",
    "MetricComponents.js",
    "PlayTypeCard.js",
    "PlaytypeSection.js",
    "PlaytypePeriod.js",
    "TrackingCardRow.js",
    "ShotChart.js",
    "DefenseHeatmap.js",
    "gameAggregates.js",
    "gamesData.js",
    "matchupData.js",
    "splitConditions.js",
    "periodFilter.js",
    "compareData.js",
    "itgData.js",
    "BallScreens.js",
    "ItgPlayer.js",
    "ItgHandleZone.js",
    "BlueprintGame.js",
    "Availability.js",
    "SingleGamePanel.js",
    "PreviewPanel.js",
    "GamePlaytype.js",
    "TeamStatus.js",
    "GamePage.js",
    "CapPage.js",
    "SchedulePage.js",
    "LineupsPage.js",
    "ComparePage.js",
    "MatchupHome.js",
    "MatchupPage.js",
    "Highlights.js",
    "OverviewTab.js",
    "splitTableData.js",
    "SplitsTable.js",
    "SplitsTab.js",
    "ShootingTab.js",
    "SeasonPaceChart.js",
    "ComparisonTab.js",
    "RadarPanel.js",
    "HistoryModal.js",
    "urlState.js",
    "GameCalendar.js",
    "Masthead.js",
    "RosterRail.js",
    "IdentityBar.js",
    "PeriodControl.js",
    "JumpBar.js",
    "ChapterNav.js",
    "MetricSearch.js",
    "CommandPalette.js",
    "appLogic.js",
    "appData.js",
    "appRoute.js",
    "App.js",
]


def fail(msg):
    print(f"[錯誤] {msg}")
    sys.exit(1)


def check_tools():
    node = shutil.which("node")
    if not node:
        fail("找不到 Node.js。請先安裝 Node（https://nodejs.org），再於專案根目錄執行 npm ci")
    needed = [ESBUILD, TAILWIND, *REACT_UMD, ROOT / "node_modules" / "subset-font"]
    if not all(p.exists() for p in needed):
        fail("找不到 esbuild / tailwindcss / react / subset-font。請先在專案根目錄執行 npm ci")
    return node


def run(cmd):
    r = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", cwd=ROOT)
    if r.returncode != 0:
        fail(f"{Path(cmd[1]).name} 執行失敗：\n{r.stderr or r.stdout}")
    return r


def build_js(node):
    parts = []
    for name in ORDER:
        src = COMPONENTS_DIR / name
        if not src.exists():
            fail(f"找不到元件：{src}")
        # 每檔外層包一層 IIFE：各檔對外一律走 window.*，包起來後 esbuild 可安全開啟 --minify-identifiers 壓縮所有區域變數
        parts.append(f"\n// ---------- {name} ----------\n;(function () {{\n")
        parts.append(src.read_text(encoding="utf-8"))
        parts.append("\n})();\n")
    BUILD_DIR.mkdir(exist_ok=True)
    CONCAT_SRC.write_text("".join(parts), encoding="utf-8")
    # 非 module、不 bundle：輸出仍是一般 <script>，window.* 指派行為不變；外層 IIFE 隔離頂層宣告後可安心壓縮識別字。
    # target=es2018：把 ?. / ?? 等語法降級，讓較舊的手機瀏覽器也能開。
    run([node, str(ESBUILD), str(CONCAT_SRC),
         "--loader:.jsx=jsx", "--jsx=transform",
         "--jsx-factory=React.createElement", "--jsx-fragment=React.Fragment",
         "--target=es2018", "--charset=utf8",
         "--minify", "--legal-comments=none",
         # external：map 照樣產在 dist/（本機除錯用、.gitignore 排除），bundle 不帶 sourceMappingURL，線上不會去要不存在的 map
         "--sourcemap=external", f"--outfile={OUT_JS}"])
    print(f"[OK] {OUT_JS.relative_to(ROOT)}（{OUT_JS.stat().st_size / 1024:.1f} KB，{len(ORDER)} 個元件）")


def build_react():
    """React 兩個檔合成一個，由自己的網站提供：unpkg 載不到時整頁會空白（2026-12-22 實測遇過）"""
    OUT_REACT.write_bytes(b"\n".join(p.read_bytes().replace(b"\r\n", b"\n") for p in REACT_UMD))
    print(f"[OK] {OUT_REACT.relative_to(ROOT)}（{OUT_REACT.stat().st_size / 1024:.1f} KB）")


def build_fonts(node):
    """要在 build_js 之後（用字取自打包檔）、build_css 之前（字型宣告附在 app.css 開頭）"""
    print(run([node, str(FONT_SCRIPT)]).stdout.strip())


def build_css(node):
    run([node, str(TAILWIND), "-c", str(TW_CONFIG), "-i", str(CSS_SRC), "-o", str(OUT_CSS), "--minify"])
    faces = json.loads(FONT_MANIFEST.read_text(encoding="utf-8"))["css"]
    OUT_CSS.write_bytes((faces + OUT_CSS.read_text(encoding="utf-8")).encode("utf-8"))
    print(f"[OK] {OUT_CSS.relative_to(ROOT)}（{OUT_CSS.stat().st_size / 1024:.1f} KB）")


def stamp_versions():
    """把產物內容雜湊寫進 index.html 的引用網址（見檔頭「快取版本號」）。"""
    html = INDEX_HTML.read_text(encoding="utf-8")
    new_html = html
    for rel, path in (("dist/react.js", OUT_REACT), ("dist/components-bundle.js", OUT_JS), ("dist/app.css", OUT_CSS)):
        ver = hashlib.sha1(path.read_bytes()).hexdigest()[:8]
        pattern = r'(src|href)="' + re.escape(rel) + r'(\?v=[0-9a-f]*)?"'
        new_html, n = re.subn(pattern, lambda m: f'{m.group(1)}="{rel}?v={ver}"', new_html)
        if n != 1:
            fail(f"index.html 應恰有 1 個 {rel} 引用，實際找到 {n} 個")
        print(f"[OK] index.html {rel}?v={ver}")
    if new_html != html:
        INDEX_HTML.write_text(new_html, encoding="utf-8")


def run_js_tests(node):
    """打包完跑前端測試（tests/js，測剛產生的 dist 打包檔）。失敗只提示、不擋打包；--no-test 可略過"""
    tests = ROOT / "tests" / "js"
    files = sorted(str(p) for p in tests.glob("*.test.js")) if tests.exists() else []
    if not files:
        return
    r = subprocess.run([node, "--test", "--test-reporter=dot", *files], capture_output=True, text=True, encoding="utf-8", cwd=ROOT)
    if r.returncode == 0:
        print(f"[OK] 前端測試通過（{len(files)} 個檔案）")
    else:
        print("[警告] 前端測試有失敗——打包照樣完成，但請先修好再提交（詳細：python scripts/run_tests.py --js）")
        print((r.stdout or "")[-3000:] + (r.stderr or "")[-1500:])


def main():
    for f in (sys.stdout, sys.stderr):
        f.reconfigure(errors="replace")   # 主控台編碼是 cp950 時印不出測試報告的 ✖：換成 ?，不要整支中斷
    node = check_tools()
    DIST_DIR.mkdir(exist_ok=True)
    build_js(node)
    build_react()
    build_fonts(node)
    build_css(node)
    stamp_versions()
    if "--no-test" not in sys.argv:
        run_js_tests(node)


if __name__ == "__main__":
    main()
