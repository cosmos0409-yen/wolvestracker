# -*- coding: utf-8 -*-
"""
Wolves Tracker - 出賽與缺陣名單（單場頁「缺陣」一列、總覽「出賽狀況」）

把某季某賽別每場 box score 的出賽／缺陣整理成一份小文件 wolves_games_index/{season}_{type}_avail：
    players: { playerId: { n 姓名, gp 出賽場數, m 場均分鐘, p 場均得分, ref? } }
             ref＝這一季（這個賽別）還沒出賽，m／p 取自前一份（例行賽 → 上季例行賽；季後賽、附加賽 → 同季例行賽）；
             前一份也沒有這個人 → 沒有 m／p（畫面不當主力）
    games:   [{ date, on: [playerId…], out: [playerId…], dnp: [playerId…] }]   由舊到新，只有灰狼球員
             on 有上場、out 缺陣、dnp 教練沒排上場（不算缺陣）；不在名單上（還沒加入、已離隊）三個都沒有

放在 wolves_games_index（已有安全規則與索引豁免），前端一次讀一份；不放比賽索引本身，因為索引每天整份重寫。
只讀單場文件的 box，0 個 NBA request；內容沒變就不寫。box 從 2025-26 起才有，更早的賽季沒有這份文件。

Usage:
    python build_availability.py --season 2026-27 --type regular [--dry-run]
    python build_availability.py --all [--dry-run]     # 依索引現有的所有 season_type（舊的先做，後面要參考）
"""

import sys
import os
import re
import json
import argparse
from datetime import datetime

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import nba_common as nc

SUFFIX = "_avail"
CONTENT_KEYS = ("players", "games")


def absence_kind(comment):
    """box 的 comment → 'dnp'（教練決定、下放發展聯盟：不算缺陣）| 'out'（傷病、停賽、輪休、未隨隊）。
    例：DNP - Coach's Decision、Inactive - Coach's Decision、DND - Injury/Illness、NWT - League Suspension"""
    return "dnp" if re.search(r"^DNP|Coach|G League", comment or "", re.I) else "out"


def game_lists(box, tricode="MIN"):
    """一場的 (on, out, dnp)：各為 [(playerId, 姓名, 分鐘, 得分)]；沒有球員資料回 None。
    開季前幾場 inactives 是空的、但球員列的 comment 有寫，兩邊要合併；同一人兩邊都有時以有寫原因的 comment 為準"""
    players = [p for p in (box or {}).get("players") or [] if p.get("tricode") == tricode and p.get("personId")]
    if not players:
        return None
    on, rest = [], {"out": [], "dnp": []}
    seen = set()
    for p in players:
        s = p.get("stats") or {}
        seen.add(p["personId"])
        if s.get("MIN"):
            on.append((p["personId"], p.get("name", ""), nc._box_minutes(s["MIN"]), s.get("PTS") or 0))
        else:
            rest[absence_kind(p.get("comment"))].append((p["personId"], p.get("name", ""), None, None))
    for p in (box or {}).get("inactives") or []:
        if p.get("tricode") == tricode and p.get("personId") and p["personId"] not in seen:
            seen.add(p["personId"])
            rest["out"].append((p["personId"], p.get("name", ""), None, None))
    return on, rest["out"], rest["dnp"]


def ref_key(season, type_key):
    """這一季還沒出賽的人，場均參考哪一份：例行賽 → 上季例行賽；季後賽／附加賽 → 同季例行賽"""
    if type_key != "regular":
        return season, "regular"
    y = int(season[:4]) - 1
    return f"{y}-{str(y + 1)[2:]}", "regular"


def summarize(dated_boxes, ref_players=None):
    """[(date, box)]（由舊到新）→ {players, games}；沒有 box 的場次略過"""
    games, acc, names = [], {}, {}
    for d, box in dated_boxes:
        r = game_lists(box)
        if not r:
            continue
        on, out, dnp = r
        for pid, name, m, p in on:
            a = acc.setdefault(pid, [0, 0.0, 0])
            a[0] += 1
            a[1] += m
            a[2] += p
        for pid, name, *_ in on + out + dnp:
            names[pid] = name or names.get(pid, "")
        games.append({"date": d, **{k: sorted(x[0] for x in v) for k, v in (("on", on), ("out", out), ("dnp", dnp))}})
    players = {}
    for pid, name in names.items():
        a = acc.get(pid)
        e = {"n": name, "gp": a[0] if a else 0}
        if a:
            # 留 4 位小數：Python 的 round(33.25, 1) 是 33.2，和站內其他地方的 33.3 不同，進位交給前端
            e["m"], e["p"] = round(a[1] / a[0], 4), round(a[2] / a[0], 4)
        else:
            r = (ref_players or {}).get(str(pid)) or {}
            if r.get("gp"):
                e.update(m=r["m"], p=r["p"], ref=True)
        players[str(pid)] = e
    return {"players": players, "games": games}


def load_boxes(db, season, type_key):
    """[(date, box)]：日期取自比賽索引，box 只取缺陣要用的兩欄"""
    idx = db.collection("wolves_games_index").document(f"{season}_{type_key}").get()
    if not idx.exists:
        return []
    col = db.collection("wolves_team_games")
    dates = sorted(g["date"] for g in (idx.to_dict() or {}).get("games", []))
    snaps = db.get_all([col.document(d) for d in dates], field_paths=["box.players", "box.inactives"]) if dates else []
    boxes = {s.id: (s.to_dict() or {}).get("box") for s in snaps if s.exists}
    return [(d, boxes.get(d)) for d in dates]


def run(db, season, type_key, dry_run=False, refs=None):
    """算出並寫入一份；回傳文件內容（沒有 box 回 None）。refs：{(season, type): players}，--all 時免得重讀剛算好的"""
    data_boxes = load_boxes(db, season, type_key)
    if not any(b for _d, b in data_boxes):
        print(f"（{season}_{type_key} 沒有 box score，略過）")
        return None
    rk = ref_key(season, type_key)
    ref = (refs or {}).get(rk)
    if ref is None:
        snap = db.collection("wolves_games_index").document("_".join(rk) + SUFFIX).get()
        ref = (snap.to_dict() or {}).get("players") if snap.exists else summarize(load_boxes(db, *rk))["players"]
    if type_key != "regular" and not ref:
        # 同季例行賽沒有 box（2024-25 以前）：缺陣的人都沒有場均，會被說成「主力 0 人缺陣」→ 不寫，前端只列名字
        print(f"（{season}_{type_key} 沒有同季例行賽可參考，略過）")
        return None
    data = summarize(data_boxes, ref)
    doc = {"season": season, "seasonType": nc.season_type(type_key)[1],
           "updatedAt": datetime.now().isoformat(timespec="seconds"), **data}
    doc_id = f"{season}_{type_key}{SUFFIX}"
    dest = db.collection("wolves_games_index").document(doc_id)
    snap = dest.get()
    old = (snap.to_dict() or {}) if snap.exists else {}
    kb = len(json.dumps(doc, ensure_ascii=False).encode("utf-8")) / 1024
    info = f"{doc_id}（{len(data['games'])} 場、{len(data['players'])} 人，{kb:.0f} KB）"
    if old and all(old.get(k) == data[k] for k in CONTENT_KEYS):
        print(f"（出賽名單沒有變動：{info}）")
    elif dry_run:
        print(f"[dry-run] 會寫入 wolves_games_index/{info}")
    else:
        dest.set(doc)
        print(f"✅ 出賽名單已寫入 wolves_games_index/{info}")
    return doc


def main():
    ap = argparse.ArgumentParser(description="出賽與缺陣名單（wolves_games_index/{season}_{type}_avail）")
    ap.add_argument("--season", help="例：2026-27")
    ap.add_argument("--type", choices=list(nc.SEASON_TYPES))
    ap.add_argument("--all", action="store_true", help="依索引現有的所有 season_type 全部重算")
    ap.add_argument("--dry-run", action="store_true", help="只算不寫入")
    ap.add_argument("--out", help="把結果另存成本機 JSON（檢查用）")
    args = ap.parse_args()
    if not args.all and not (args.season and args.type):
        ap.error("需指定 --season 與 --type，或用 --all")
    db = nc.init_firebase()
    if not db:
        print("❌ 無法連線 Firebase")
        sys.exit(1)
    if args.all:
        pat = re.compile(rf"(\d{{4}}-\d{{2}})_({'|'.join(nc.SEASON_TYPES)})")
        ids = [m.groups() for m in (pat.fullmatch(d.id) for d in db.collection("wolves_games_index").list_documents()) if m]
        todo = sorted(ids, key=lambda x: (x[0], x[1] != "regular", x[1]))   # 同季例行賽先做
    else:
        todo = [(args.season, args.type)]
    refs, docs = {}, {}
    for s, t in todo:
        doc = run(db, s, t, args.dry_run, refs)
        if doc:
            refs[(s, t)] = doc["players"]
            docs[f"{s}_{t}{SUFFIX}"] = doc
    if args.out:
        with open(args.out, "w", encoding="utf-8") as f:
            json.dump(docs, f, ensure_ascii=False)


if __name__ == "__main__":
    main()
