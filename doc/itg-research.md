# NBA Inside the Game 數據調查（2026-12-19）

> 調查用的參考文件，還沒接進專案。定義依 NBA.com 官方詞彙表與說明文章整理成中文；測試是在 2026-12-19 實際打 API 的結果。
> 已決定的事：接入順序 Ball Screens → 引力／Leverage／Shot Difficulty → Handle Score → Zone（攻守都抓）；中文名稱：Gravity＝**引力**、Leverage＝**勝負影響值**（照 NBA 網頁 ×10 顯示）、Shot Difficulty＝**出手難度**（xFG%＝預期命中率、FG%+＝超出預期）、Ball Screens＝**擋拆**（roll 順下／pop 外拆／slip 假擋順下／ghost 假掩護；drop 沉退／switch 換防／blitz 夾擊／show 上提後回位／up to touch 上提貼防／contain 延阻）、Handle Score＝**持球分數**、Zone Defense＝**區域聯防**（對應「人盯人」）；Blueprint **只接賽後報告的數值模組**（不取英文文字、摘要、影片說明），賽前報告不接。

## 一、共同規則（每支都一樣）

- **只有整季數字**。`DateFrom`、`LastNGames`、`GameID`、`OpponentTeamID`、`Location`、`Period`、`Month`、`GameSegment`、`PerMode`（Ball Screens 以外）都**不會報錯，只會默默回傳整季**。實作時絕對不能套 `_with_date()`。
- 網頁上的選單只有「賽季」和「賽別」兩個（Shot Difficulty 多一個球隊、Zone 多一個攻／守、Ball Screens 多幾個），沒有任何日期篩選。
- 賽別參數值：`Pre Season`、`Regular Season`、`Playoffs`、`All Star`、`PlayIn`、`IST`（NBA 盃）。
- 沒資料時回 HTTP 500＋空內容（不是空陣列）。只有 Ball Screens 在「賽別存在但還沒打」時回 0 筆。
- 球員類的 API 都有**出賽門檻**，未達門檻的球員抓不到，用 `PlayerID` 指定也一樣是 0 筆。
- 用 Python 後端（`nc.fetch_with_retry`、現有指紋）8 支全部第一次就成功。

### 各賽季 × 賽別的筆數

格式：季前／例行／季後／明星賽／附加賽／NBA 盃（✗＝無資料）

| API | 2024-25 | 2025-26 | 2026-27 |
|---|---|---|---|
| `gravityleaders` | 全 ✗ | ✗／234／155／44／71／257 | 389／276／✗／✗／✗／✗ |
| `leverageleaders` | 全 ✗ | ✗／234／155／53／71／266 | 389／276／✗／✗／✗／✗ |
| `shotqualityleaders` | 全 ✗ | 89／125／71／25／38／139 | 92／133／✗／✗／✗／✗ |
| `handlescore` | 全 ✗ | ✗／2456／186／✗／✗／✗ | 41／754／✗／✗／✗／✗ |
| `zonedefenseteamleaders`（攻、守相同） | 全 ✗ | ✗／30／16／✗／8／✗ | 30／30／✗／✗／✗／✗ |
| `ballscreensteam` | ✗／30／16／✗／✗／參數錯誤 | 同左 | ✗／30／0／✗／✗／參數錯誤 |
| `ballscreensplayer`（只抓灰狼） | ✗／188／115／✗／✗／參數錯誤 | ✗／166／80／✗／✗／參數錯誤 | ✗／132／0／✗／✗／參數錯誤 |

2026-27 的 NBA 盃目前抓不到（2025-26 有），原因待確認。專案規則是附加賽不寫快照、也不另外處理 NBA 盃，所以實際只會抓例行賽和季後賽。

---

## 二、引力（Gravity）— `gravityleaders`

**定義**：一名進攻球員把防守者「拉」離原本位置的程度。模型先依球的位置和球員站位，算出這名球員「照理會受到多少防守壓迫」（預期防守壓迫），再跟「實際受到多少」比較，差值就是引力。正值代表吸引到比預期更多的防守注意。官方說是 -100～100 的標準化分數、0＝聯盟平均。
- 只在 10 名球員和球都在前場時計算，搶籃板的情況不算。
- 外線／禁區以距籃框 **20 呎**為界；持球／無球分開算，共 4 種情境＋整體。

**參數**：`LeagueID`、`Season`、`SeasonType`；另外 `TeamID`、`PlayerID` 有效。

**欄位**（每位球員 28 欄）
| 欄位 | 意思 |
|---|---|
| `FRAMES` | 有計算引力的追蹤影格數；**÷600＝網頁上的 GV-MP（分鐘）** |
| `AVGGRAVITYSCORE` | 整體平均引力（網頁顯示的就是這欄） |
| `GRAVITYSCORE` | 另一個平均值，和 AVG 相差一點，算法差在哪**待確認** |
| `ONBALLPERIMETER*`／`OFFBALLPERIMETER*`／`ONBALLINTERIOR*`／`OFFBALLINTERIOR*` | 持球外線／無球外線／持球禁區／無球禁區，各有 `FRAMES`、`GRAVITYSCORE`、`AVG…GRAVITYSCORE` |
| `GAMESPLAYED`、`MINUTES`、`PTS`、`REB`、`AST` | 出賽、場均上場時間與得分、籃板、助攻 |
| 其他 | `PLAYERID`、名字、背號、球隊 |

**觀察**：
- 目前名單裡出賽最少的是 18 場，門檻規則待確認。A. Edwards 用 `PlayerID` 查是 0 筆。
- 實際數值大約落在 -25～+24，跟官方說的「-100～100、無球 80 以上很可怕」對不太起來，可能官方講的是單一影格的分數，**待確認**。

**灰狼（2026-27 例行賽，整體／持球外線／無球外線／持球禁區／無球禁區）**：L. Ball 6.2／3.5／12.5／-13.5／-2.8；J. McDaniels 5.0；A. Dosunmu 3.7；T. Shannon Jr 3.3；B. Hyland 3.3；T. Lyles 1.7；J. Kuminga 1.0；J. Beringer -7.6；R. Gobert -9.0。

---

## 三、Leverage — `leverageleaders`

**定義**：每個事件對「贏球機率」的影響，再把功勞分給場上攻守雙方的球員。勝率由模型依比分、剩餘時間等比賽狀態預測。比較的方式是拿實際結果跟相反的結果比：例如投進，就跟「沒進、被對手搶下籃板」比。
- 分配功勞時會參考 xFG%（出手越難，射手拿越多）、防守壓迫、出手是自己創造還是被助攻，以及事件的前後關係（抄截後快攻得分，抄截者多拿）。
- 官方說法：分數 1.0 大約等於勝率提高 10%。

**參數**：同引力（`TeamID`、`PlayerID` 有效）。

**欄位**
| 欄位 | 意思 |
|---|---|
| `FULL` | 總 Leverage（網頁「TOT LVG」） |
| `OFFENSE`／`DEFENSE` | 進攻端／防守端；**`FULL` 剛好等於兩者相加** |
| `SHOOTING` | 投籃（含罰球）進與不進 |
| `CREATION` | 創造出手：自己創造的出手價值，加上助攻與潛在助攻 |
| `REBOUNDS` | 籃板（自己或球隊搶到） |
| `TURNOVERS` | 失誤（通常是負值） |
| `ONBALLDEF` | 持球防守：火鍋、抄截、干擾投籃等 |
| `GAMESPLAYED`、`MINUTES`、`PTS`、`REB`、`AST` | 同引力 |

**觀察**：
- **網頁顯示值＝API 值 ×10**（Luka API 0.419，網頁 4.19）。
- 五個細項加總約等於 `FULL`，誤差在 0.014 內。
- 不同出賽數的球員數值相近，推測是場均，**待確認**。

**灰狼**：J. McDaniels 總 0.214（進攻 0.073、防守 0.141）。

---

## 四、Shot Difficulty（出手難度）— `shotqualityleaders`

**定義**：xFG%（預期命中率）是「聯盟平均球員在完全相同情境下投進的機率」。模型不看球員是誰、進攻時間、比分，只看出手前 1 秒（60 影格）到出手瞬間的姿態資料，跳投和籃下終結各用一個模型。
- 射手特徵：距離、身體傾斜、頭部朝向、速度、朝籃框的速度、轉身、滯空時間等。
- 防守特徵：最近防守者的手和球的距離、手的相對高度、干擾角度、視線遮擋、髖部距離、防守者速度、防守壓迫等。
- 防守壓迫分數（0～1）由 7 個子分數加權組成：絕對距離、相對距離、傳球路線、籃框連線、中間有沒有人、速度差、移動方向。注意：壓迫高不一定代表防守好。

**參數**：`LeagueID`、`Season`、`SeasonType`、`TeamID`（0＝全聯盟）；`PlayerID` 有效。
- **要用 `TeamID=0`**：帶灰狼的 TeamID 時會少掉 `FGM/FGA/FG2M/FG2A/FG3M/FG3A` 和它們的名次，其他數值一樣。

**欄位**（60 欄，大多附 `_RANK`，也就是 API 自己排好的聯盟名次）
| 欄位 | 意思 |
|---|---|
| `AVGSHOTQUALITY` | xFG%（0～1），越低代表出手越難 |
| `AVGMADESHOTQUALITY`／`AVGMISSEDSHOTQUALITY` | 投進／沒進那些球的平均 xFG% |
| `MINSHOTQUALITYONMAKE` | 投進的球裡最低的 xFG%，也就是最難的那一球 |
| `AVGSHOTQUALITY2PT`／`3PT`（含進／沒進版本） | 兩分／三分 xFG% |
| `FGPCT`、`FGPCTABOVEEXPECTED` | 命中率、FG%+（實際 − 預期） |
| `FG3PCT`、`FG3PCTABOVEEXPECTED` | 三分命中率、三分 FG%+ |
| `FGM`／`FGA`／`FG2*`／`FG3*` | 出手與命中次數 |
| `AVGDEFENDERBALLDISTANCE` | 防守者和球的距離（網頁「DEF DIST」，單位待確認） |
| `AVGDEFENDERPRESSURESCORE` | 防守壓迫（網頁「DEF PS」，0～1） |
| `AVGDEFENSIVEHANDHEIGHT`、`AVGSHOOTERSPEED`、`AVGROTATIONDEGREES` | 防守者手高、射手速度、轉身角度：**網頁沒顯示、詞彙表沒寫**，單位待確認 |

**觀察**：門檻是出手數，目前名單最少 159 次出手，灰狼只有 5 人達標（McDaniels、Kuminga、Ball、Dosunmu、Hyland）。

---

## 五、Handle Score（運球）— `handlescore`

**定義**：一段運球進攻有多有效、多精彩，打成一個分數。模型是用專家做的 1 萬多次「A、B 兩段運球哪段比較好」比較訓練出來的（2023-24～2025-26 的上千個回合），再結合整段動作的節奏，以及運球數、胯下、背後、轉身、甩開防守者等可數的細項。官方說 95 分以上才算頂尖。

**參數**：只有 `Season`、`SeasonType` 有效，`TeamID`、`PlayerID` 都被忽略，只能整季整包抓（2026-27 目前 754 筆、2025-26 例行賽 2456 筆）。

**資料單位**：**一筆＝一段運球**，而且只收 **60 分以上**的（目前最低 60.0、最高 80.7、中位數 63.2）。目前涵蓋 333 場，一場最多 7 筆，灰狼 53 筆。

**欄位**（35 欄）
| 欄位 | 意思 |
|---|---|
| `GAME_ID`、`GAME_DATE`、主客隊 | 哪一場（可以對到單場頁） |
| `PERIOD`、`POSSESSION`、`START_GAME_CLOCK`、`END_GAME_CLOCK` | 節次、第幾個回合、起訖時間 |
| `PLAYER_ID`、`PLAYER_NAME`、球隊 | 持球者 |
| `HANDLE_SCORE` | 分數 |
| `DRIBBLES`、`THROUGH_LEGS_COUNT`、`BEHIND_BACK_COUNT`、`SPIN_COUNT`、`HAND_SWITCH_COUNT`、`TOTAL_MANEUVERS` | 運球數、胯下、背後、轉身、換手、花式動作合計（胯下＋背後） |
| `TOTAL_DISTANCE`、`MAX_SPEED` | 移動總距離（呎）、最高速度（英里／小時） |
| `START_DISTANCE_TO_BASKET`、`END_DISTANCE_TO_BASKET`、`NET_DISTANCE_CHANGE` | 開始、結束時離籃框多遠，以及推進了多少（呎） |
| `AVG_PRIMARY_DEFENDER_DISTANCE` | 主防者平均距離 |
| `DEFENDER_ON_GROUND` | 防守者有沒有跌倒 |
| `VIDEO_DATA` | 影片：videos.nba.com 的 mp4（3 種解析度）、HLS、縮圖、字幕檔、`PLAYLIST` |

**注意**：影片網址可以直接播，但那是 NBA 的影片，建議只連結出去、不嵌進我們的頁面。

---

## 六、Zone Defense（區域聯防）— `zonedefenseteamleaders`

**定義**：模型把每個**半場**回合標成區域聯防或人盯人。依據是 5 名防守者整個回合的移動模式：人盯人會跟著自己的人走，區域會守住位置、把切入的人交給下一個人。官方說聯盟大約 2.5% 的回合是區域聯防。

**參數**：`type=defense`（該隊自己防守時用 zone 的情況）或 `type=offense`（該隊進攻時遇到 zone 的情況）。`TeamID` 被忽略，反正一次就是 30 隊。

**欄位**（攻、守欄位名稱完全相同，45 欄，大多附 `_RANK`）
| 欄位 | 意思 |
|---|---|
| `GP`、`POSS` | 出賽數、半場回合數 |
| `POSS_ZONE`、`PCT_POSS_ZONE`、`POSS_ZONE_PTS` | zone 回合數、占比、得分 |
| `PTS_PER_POSS_ZONE`／`_NO_ZONE` | zone／人盯人時的每回合得分（防守端就是失分） |
| `PCT_FGA_2PT_*`、`PCT_FGA_3PT_*` | 兩分、三分出手占比 |
| `PCT_TOV_*` | 失誤率 |
| `DREB_PCT_*`、`OREB_PCT_*` | 防守、進攻籃板率 |
| `FG_PCT_*`、`FG3_PCT_*` | 命中率、三分命中率 |

**灰狼（2026-27）**：
- 防守端用 zone 0.5%（第 27）。
- 進攻端遇到 zone 2.5%、63 個回合，每回合 1.016 分（第 8）；遇到人盯人是 0.802 分。
- 聯盟整體 zone 占比 2.28%，最常用的是 MIA 8.9%、LAL 8.6%、PHI 6.3%。

**待確認**：人盯人每回合才 0.80 分，比一般整體效率低很多，推測只算半場回合（不含快攻），需要核對。

---

## 七、Ball Screens（擋拆）— `ballscreensteam`／`ballscreensplayer`

**定義**：先用追蹤資料找出「像掩護」的時刻，再用兩個模型判斷是不是真的掩護、是擋拆還是手遞手（DHO）。**手遞手也算在內**。接著依移動、距離、站位、對位，判定 4 個人各自做了什麼：

| 角色 | 分類 |
|---|---|
| 持球者 | 使用掩護、拒絕掩護（reject）、其他；再細分重新掩護（re-screen：同一個掩護用兩次）、snake（用完掩護後橫切回掩護者前方）、拒絕後再 snake |
| 掩護型式 | drag（快攻中的掩護）、double（雙人掩護） |
| 掩護者 | roll（往籃框切，含 short roll）、pop（拉到三分線）、slip（還沒擋到就切）、ghost（假裝要擋，再拉到外線）、其他 |
| 持球者的防守者 | over（從掩護上方繞過）、under（從掩護者和籃框之間鑽過）、switch（換防）、blitz（兩人在掩護上方包夾持球者）、其他；遇到重新掩護時看最後一次 |
| 掩護者的防守者 | up to touch（貼到掩護位置）、drop（退到掩護者後方、靠籃框）、show（上前一步再退回）、contain（擋在持球者和掩護者之間）、switch、blitz、其他 |

### 全隊 `ballscreensteam`
- **參數**：`TypeGrouping=offense|defense`；`PerMode=PerGame|Totals|Per100Possessions`（每回合得分三種都一樣）；`TeamID` 有效；`minBallScreens` 被忽略。
- **欄位**（116 欄）：`GP`、`TEAM_POSS`（全隊總回合）、`POSS`（至少有一次掩護的回合）、`PTS`、`PTS_PER_POSS`、`BALL_SCREENS`（掩護次數）、上表每一類的次數加 `PCT_` 占比，全部附 `_RANK`。
- **灰狼**：場均 77 次擋拆，每回合 1.13 分；掩護者 roll 場均 43 次。

### 球員組合 `ballscreensplayer`
- **資料單位**：**持球者 × 掩護者 × 掩護者防守者的策略**。策略有 All（全部合計）加上 7 種：Up to Touch、Drop、Show、Contain、Switch、Blitz、Other。
  - 進攻端看的是這對組合「遇到」哪種防守策略。
  - 防守端（`TypeGrouping=defense`）一列是「持球者的防守者 × 掩護者的防守者」，看的是他們「用了」哪種策略。
  - 另有 `PCT_COVERAGE_FREQ`：這種策略占這對組合所有掩護的比例。
- **參數**：
  - `minBallScreens=Y`：只列超過門檻的組合（目前 All 那列最少 31 次）。
  - `minBallScreens=N`：全部組合（灰狼 115 對、419 列）。
  - `TeamID` 有效（不帶會是全聯盟 3,600 列以上）；`PlayerID` 被忽略。
  - `PerMode` 同全隊。
- **欄位**：127 欄，就是全隊欄位加上兩名球員的 ID 和名字。
- **灰狼最常用的組合（總數，All）**：Ball＋Gobert 318 次掩護、每回合 1.11 分；Dosunmu＋Gobert 145 次、1.02 分；Ball＋Kuminga 135 次、1.11 分；Hyland＋Beringer 132 次、1.14 分；Hyland＋Gobert 117 次、1.21 分；Hyland＋Lyles 116 次、1.17 分。

---

## 八、Blueprint（12-19 決定：只接賽後報告的數值模組，見第十一節）

每場賽前／賽後的 AI 報告。`stats.nba.com/stats/aiscoutavailability?GameDate=` 只回傳當天哪幾場有報告；報告本體是伺服器端直接寫在 www.nba.com 的網頁裡，內容有預測先發、傷兵、「致勝關鍵」英文文字、「關注球員」（引力、Leverage、FG%+）。

---

## 九、接入時的估算

- **每日 request**：引力、Leverage、Shot Difficulty、Handle Score 各 1；Zone 攻／守 2；Ball Screens 全隊攻／守 2；球員組合攻／守 2（`Totals`＋`N`＋灰狼 `TeamID`）。**共 10 個**。
- **歷史回補**：2025-26 全部都有；2024-25 只有 Ball Screens。
## 十、待確認項的查證結果（2026-12-19）

1. **引力的兩種平均**：已確認。
   - `GRAVITYSCORE`＝**每場引力的簡單平均**：276 人的「值 × 出賽數」全部剛好是 2～3 位小數的整齊數字，代表是逐場值加總再除以場數。
   - `AVGGRAVITYSCORE`＝**依影格數加權的平均**：等於四種情境用 `FRAMES` 加權，誤差 ≤ 0.0002；`FRAMES` 也剛好是四種情境相加。
   - 這代表**每日快照相減可以精確拆出單場引力**：拿兩天的「GRAVITYSCORE × GP」相減。要拆加權版就改用「AVG × FRAMES」相減。
   - 有引力的分鐘數只占上場時間的 16～24%，因為只有 10 人都在前場時才算。
2. **數值範圍**：本季整體 -13.1～18.5；四種情境最大範圍是持球禁區 -40.5～9.7。官方說的 -100～100 是理論上的標準化範圍（推測是單一影格），季平均自然集中在 ±25 以內。做法：只看相對大小和聯盟名次，不要套官方「80 以上很可怕」的說法。
3. **Leverage 是場均**：已確認。2025-26（平均 70 場）和 2026-27（平均 24 場）的數值大小相同（中位數 0.115 對 0.093），和出賽數的相關係數只有 0.16，所以不是總數。
   - 單位：網頁 1.0＝勝率約 +10%，網頁又是 API ×10，所以 **API 值本身就是勝率變化**（0.1＝10 個百分點）。
   - 五個細項加總比 `FULL` 平均少 0.008，最多差 0.028，應該還有沒公開的小類別。
4. **Shot Difficulty 欄位單位**：
   - `AVGROTATIONDEGREES` **全部 133 人都是 0**，欄位沒填，不用。
   - `AVGDEFENDERBALLDISTANCE`（網頁 DEF DIST，直接顯示原值）、`AVGDEFENSIVEHANDHEIGHT` 推定是**英吋**：賽後 Blueprint 的逐球資料裡，籃下 1.1 呎的出手干擾距離 30.4、25 呎三分是 98.3，只有英吋說得通；手高 76～94（約 6.3～7.8 呎）也合理。
   - `AVGSHOOTERSPEED` 2.8～8.5，推定是英里／小時（Handle Score 的速度用 MPH），**無法完全確認**，建議不顯示。
5. **Zone 的每回合得分**：它的口徑**跟一般效率不同**。
   - 30 隊加總：`POSS` 是官方總回合的 92%，但推算出的總得分只有實際的 64%（扣掉罰球也只有 77%）。聯盟每回合得分 0.79，一般口徑是 1.135。
   - 推測是只算半場陣地戰（回合可能用「進攻機會」來算），而且不含罰球。
   - 做法：只拿來比「zone 對人盯人」和看聯盟名次，**不可以跟站內其他效率數字放在一起比**。
6. **2026-27 NBA 盃**：一般的 `leaguedashteamstats` 已經有 2026-27 NBA 盃資料（灰狼 4 場；最後一場盃賽在 12-11），只有 Inside the Game 這幾支還沒產出，屬於 NBA 那邊的延遲。專案本來就不處理 NBA 盃，所以不影響。

## 十一、新發現：賽後 Blueprint 有逐球 xFG%

`https://www.nba.com/inside-the-game/blueprint/{GAME_ID}/postgame` 的 `__NEXT_DATA__`（`props.pageProps.report`）裡有數值模組，**用 Python `nc.nba_get` 抓得到**（HTTP 200、約 480 KB）：

| 模組 | 內容 |
|---|---|
| `shot_difficulty` | **整場每一球**（範例那場 161 球）：節次、比賽時間、進攻時間、兩分／三分、進沒進、射手、最近防守者、`expFieldGoalPct`、干擾距離、干擾高度、出手高度、射手速度、出手距離、出手時間、`x`／`y` 座標（跟 shotchartdetail 的 `LOC_X/LOC_Y` 同一套座標）、`ngssEventId` |
| `gravity_spotlight` | 每隊 1 名球員的單場引力：整體＋四種情境，附英文摘要 |
| `leverage_spotlight` | 每隊 1 名球員的單場 Leverage：總分＋投籃／創造／持球防守／籃板／失誤 |
| `team_top_sets` | 每隊 3 種最常用的戰術群組：本場與整季的得分效率、兩分／三分進球 |
| `defining_moments` | 5 個關鍵回合，附影片網址和英文說明 |
| `top_performers`、`defensive_spotlight` | 英文摘要為主 |

- **產出時間**：`aiscoutavailability?GameDate=` 的 `postgameReports` 會標出哪幾場已有賽後報告。12-10～12-17 的 `updatedAtUtc` 都是**隔天美東 06:00**（台北 19:00）左右，當天所有場次一次全部出齊；12-18 的場次要等 12-19 美東 06:00。台北 03:00 的主排程跑的時候，前一個美東比賽日的報告早就出好了，時間來得及。
- 盃賽淘汰賽的 GAME_ID 是另一個系列（例如 `0022601225`），對照單場時要注意。
- 已跟 Box Score 核對：那場 LAC 81／86、CHA 80／85，**大約涵蓋 94% 的出手**，少的幾球推測是補籃或大號三分這類模型不評分的出手。

## 來源

- [Inside the Game 詞彙表](https://www.nba.com/news/inside-the-game-stat-glossary)
- [Intro to Gravity](https://www.nba.com/news/intro-to-gravity-stat-nba-2025)
- [Leverage 說明](https://www.nba.com/news/leverage-stat-explainer)
- [Ball Screen Actions 說明](https://www.nba.com/news/measuring-the-impact-of-ball-screens-with-aws-machine-learning)
- [Intro to Handle Score](https://www.nba.com/news/intro-to-handle-score)
- [Zone Defense 說明](https://www.nba.com/news/detecting-zone-defense-measuring-impact)
- [Defensive Pressure Score 說明](https://www.nba.com/news/understanding-defensive-pressure-score)
- [Expected FG% 說明](https://www.nba.com/news/intro-to-expected-field-goal-percentage)
