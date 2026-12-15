# 你畫我猜 API 文件

WebSocket relay 遊戲事件規格。前端 → 後端 6 種事件,後端 → 前端 7 種事件。本分支使用下列事件與欄位。

---

## 1. 概覽

- 前端與 Node.js／TypeScript 遊戲後端分別連到隊友的 Python `socket_server`，預設 `ws://localhost:8765`。可用 `WS_SERVER_URL` 指定閘道。
- 遊戲後端透過 `!Register Server` 登記。玩家送 `{event,data}`，後端收到 `{from,message:{event,data}}`；後端送 `{to:[from],message:{event,data}}`，玩家只收到內層 `message`。`startGame` 可省略 `data`。
- 前端 `src/models/types.ts` 必須與後端 `src/protocol/types.ts` 保持一致。
- 事件名稱採 camelCase。`createRoom`、`joinRoom`、`roomJoined`、`error` 來自後端 README,其餘為建議命名。
- 動作分兩類:
  - **狀態機動作**:由後端依狀態推進,統一用 `stateChanged` 通知前端,每次都帶計時器。
  - **臨時動作**:由前端事件或斷線觸發,各自獨立。

### 事件總表

| 事件 | 方向 | 類別 | 用途 |
| --- | --- | --- | --- |
| `createRoom` | 前端 → 後端 | 臨時 | 建立房間 |
| `joinRoom` | 前端 → 後端 | 臨時 | 加入房間 |
| `startGame` | 前端 → 後端 | 臨時 | 房主開始遊戲 |
| `selectWord` | 前端 → 後端 | 臨時 | 繪畫者用編號選字 |
| `draw` | 前端 → 後端 | 臨時 | 繪畫者送出筆畫 |
| `chat` | 前端 → 後端 | 臨時 | 聊天或猜答案 |
| `roomJoined` | 後端 → 前端 | 臨時 | 建立或加入成功 |
| `error` | 後端 → 前端 | 臨時 | 操作失敗 |
| `stateChanged` | 後端 → 前端 | 狀態機 | 切換狀態並附資料,一定帶計時器 |
| `updatePlayers` | 後端 → 前端 | 臨時 | 更新完整玩家列表,不切換狀態 |
| `updateHint` | 後端 → 前端 | 臨時 | 更新提示文字,不切換狀態 |
| `draw` | 後端 → 前端 | 臨時 | 轉發筆畫給其他人 |
| `chat` | 後端 → 前端 | 臨時 | 廣播或轉發訊息 |

---

## 2. 遊戲規則

### 2.1 名詞

| 名詞 | 意思 |
| --- | --- |
| 一次 (turn) | 一位繪畫者從選題到結算的完整流程 |
| 一輪 (round) | 房內每位玩家都當過一次繪畫者,順序隨機 |
| 一場遊戲 | 連續兩輪,每位玩家都當過兩次繪畫者 |

總輪數固定為兩輪,所以後端只廣播目前是第幾輪(1 或 2)。一場遊戲共有「玩家人數 × 2」次繪畫。第 2 輪的第一位繪畫者可以與第 1 輪的最後一位相同。

### 2.2 房間規則

- 網站只有首頁。玩家輸入暱稱(最多 12 字,可重複)後二選一:建立房間或加入房間。
- 建立房間:系統從 `0001` 到 `9999` 挑一個未使用的房號,建立者成為房主。
- 加入房間:輸入房號加入已存在的房間。
- 房間人數最少 2 人才能開始遊戲,最多 10 人。
- 沒有公開房間,沒有自動配對。遊戲開始後不能加入。
- 無法加入的情況:房號格式錯、房間不存在、房間已滿(10 人)、遊戲已開始。
- 不支援斷線重連,斷線視為離開房間。
- 一場遊戲結束(頒獎)後回到等待,所有玩家的分數回到 0、輪數回到 1,房間成員保留。

---

## 3. 資料型別

### 3.1 Player

玩家列表包含所有成員的暱稱、房主標記、繪畫者標記、已答對標記,以及對應的分數與排名。玩家沒有 id,也不需要:後端傳給某位玩家的封包中,凡是他自己的暱稱,後面都加上「(You)」這個字串作為提示,例如「小明(You)」。成員的辨識與對應(例如加分表、同名玩家)由後端自行處理,前端不需要比對暱稱。

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| `nickname` | string | 暱稱,最多 12 字,可重複 |
| `isHost` | boolean | 是否為房主 |
| `isDrawer` | boolean | 是否為目前繪畫者 |
| `hasGuessed` | boolean | 本次是否已答對 |
| `score` | int | 目前分數 |
| `rank` | int | 該玩家的排名,從 1 開始,同分並列同名次。`players` 不需依排名排序,只有 `ranking` 需要排序 |

### 3.2 GameState

| 值 | 說明 |
| --- | --- |
| `waiting` | 等待 |
| `selecting` | 選題 |
| `drawing` | 繪畫 |
| `settling` | 結算(對應前端目前的 `revealing`,建議改名) |
| `awarding` | 頒獎 |

> 前端另有 `guessing` 與 `guessed` 兩個畫面,它們是每位玩家各自的畫面,不屬於全房間狀態。建議由前端依 `isDrawer` 與 `hasGuessed` 推導。

### 3.3 DrawData（畫布動作）

同一個 `draw` 事件承載三種動作。欄位沿用前端 DrawingPad 與 ShowingPad 的表示法。

| type | 欄位 | 畫布行為 |
| --- | --- | --- |
| `stroke` | `tool: "pen" 或 "eraser"`、`color`、`size`、`points` | 批次繪製筆畫。color 是六位十六進位色碼（含 #）；size 是正的有限數值，以畫布像素計，目前工具列為 5、10、18。橡皮擦在前端用 destination-out，顯示寬度為 size 的三倍。 |
| `fill` | `color`、`point` | 油漆桶。從指定位置開始填入色碼。 |
| `clear` | 僅 `type` | 清空畫布。 |

`point` 與 `points` 中的每個點都是 `{x,y}`，x、y 介於 0 與 1（含端點）。前端約每 50 ms 送一批；每批 1～2048 點，只轉發同一房間的其他玩家。單點代表點畫，順序按發送順序保留。

### 3.4 TimerInfo(建議)

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| `remainingSec` | int | 剩餘秒數,前端自行倒數;每個 `stateChanged` 都一定要帶 |

### 3.5 WordChoice(建議)

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| `index` | int | 選項編號,從 1 開始 |
| `word` | string | 題目文字 |

### 3.6 ErrorCode(建議值,正式值以 `protocol/types.ts` 為準)

| 代碼 | 觸發情況 |
| --- | --- |
| `INVALID_ROOM_ID` | 房號格式錯誤 |
| `ROOM_NOT_FOUND` | 房間不存在 |
| `ROOM_FULL` | 房間已滿(10 人) |
| `GAME_STARTED` | 遊戲已開始,無法加入 |
| `NICKNAME_INVALID` | 暱稱為空或超過 12 字 |
| `NOT_HOST` | 非房主送出 `startGame` |
| `NOT_ENOUGH_PLAYERS` | 人數不足 2 人,無法開始 |

---

## 4. 前端 → 後端

### 4.1 createRoom

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| `nickname` | string | 暱稱,最多 12 字 |

- 成功:回傳 `roomJoined`(`isHost` 為 `true`),並啟動該房間的狀態機,進入 `waiting`。
- 失敗:回傳 `error`。

### 4.2 joinRoom

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| `nickname` | string | 暱稱,最多 12 字 |
| `roomId` | string | 四位數房號,例如 `0042` |

- 成功:回傳 `roomJoined`(`isHost` 為 `false`),全房間收到 `updatePlayers`。
- 失敗:回傳 `error`(`INVALID_ROOM_ID`、`ROOM_NOT_FOUND`、`ROOM_FULL`、`GAME_STARTED`、`NICKNAME_INVALID`)。

### 4.3 startGame

無 payload。

- 條件:房主、在 `waiting`、人數 2 到 10 人。
- 成功:進入第 1 輪的 `selecting`。
- 失敗:回傳 `error`(`NOT_HOST` 或 `NOT_ENOUGH_PLAYERS`)。

### 4.4 selectWord

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| `index` | int | 從 `selecting` 的 `wordChoices` 中選的編號 |

- 每次選字，後端從剩餘至少 3 個可用單字的類別中等機率抽 1 類，再從該類隨機抽 3 個不同的字。整場兩輪內，已列為選項的字都會排除，新的一場重新抽取。
- 只有當前畫家能在 `selecting` 階段選字，編號為 1、2、3。只有畫家收到候選字。
- 成功:進入 `drawing`。
- 以後端的 15 秒截止時間為準。到期自動選第一個字並進入 `drawing`，逾時送到的選字無法覆蓋結果。

### 4.5 draw

只有處於 drawing 的當回合畫家可傳送，其他身分或階段回 `INVALID_ACTION`。格式見 3.3，格式不符回 `INVALID_PACKET`。收方使用相同格式。

```jsonl
{"type":"stroke","tool":"pen","color":"#2d2a5e","size":5,"points":[{"x":0.12,"y":0.34}]}
{"type":"stroke","tool":"eraser","color":"#2d2a5e","size":10,"points":[{"x":0.35,"y":0.18}]}
{"type":"fill","color":"#ffcd57","point":{"x":0.4,"y":0.6}}
{"type":"clear"}
```

### 4.6 chat

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| `text` | string | 訊息文字 |

- 任何玩家、任何時候都可以送出。
- 沒有獨立的 `guess` 事件。`drawing` 中猜題者的 `chat` 由後端拿來比對答案,處理規則見第 7 節。

---

## 5. 後端 → 前端

### 5.1 roomJoined

對象:該玩家。建立或加入成功時送出。

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| `roomId` | string | 房號 |
| `isHost` | boolean | 建立者為 `true`,加入者為 `false` |
| `players` | Array of Player | 目前房內玩家 |

```json
{
  "roomId": "0042",
  "isHost": true,
  "players": [
    { "nickname": "小明(You)", "isHost": true, "isDrawer": false, "hasGuessed": false, "score": 0, "rank": 1 }
  ]
}
```

### 5.2 error

對象:該玩家。操作失敗時送出。

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| `code` | ErrorCode | 見 3.6 |
| `message` | string | 選填,給人看的說明 |

```json
{ "code": "ROOM_FULL", "message": "房間已滿" }
```

### 5.3 stateChanged

所有狀態機動作都用這個事件。事件裡的 `state` 就是前端要切換到的狀態,前端依 `state` 切換畫面並使用附帶的資料欄位,不需要自己推算狀態。每個狀態都一定帶計時器。

**共用欄位:**

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| `state` | GameState | 要切換到的狀態,見 3.2 |
| `timer` | TimerInfo | 計時器,每個狀態都一定要帶 |
| `round` | int | 目前是第幾輪,1 或 2 |
| `hint` | string | 繪畫中依收件者顯示題目或猜題提示。其他階段一律等於 `state`（`waiting`、`selecting`、`settling`、`awarding`）。 |
| `players` | Array of Player | 完整玩家列表 |

**各 state 的專屬欄位:**

| state | 前端執行 | 發送對象 | 專屬欄位 |
| --- | --- | --- | --- |
| `waiting` | 切到等待畫面,房主顯示開始鈕 | 全房間 | 無 |
| `selecting` | 切到選題畫面:`isDrawer` 為 `true` 顯示編號選字,否則顯示等待並顯示繪畫者暱稱 | 逐人 | `isDrawer`;`wordChoices`(Array of WordChoice,只給繪畫者);`drawerNickname`(只給其他人) |
| `drawing` | 切到繪畫畫面:繪畫者開啟畫布,其他人切到觀看與猜答案 | 逐人 | `isDrawer`;`canvas` 為 `open`(只給繪畫者) |
| `settling` | 切到結算畫面,顯示加分表;繪畫者關閉畫布 | 逐人 | `scores`(加分表,Array of `{nickname, delta}`);`canvas` 為 `close`(只給繪畫者) |
| `awarding` | 切到頒獎畫面 | 全房間 | `ranking`(Array of `{rank, nickname, score}`,依排名排序) |

**補充說明:**

- 可選文字只出現在繪畫者的 `selecting` 封包。需要逐人發送的狀態,後端對每位玩家各送一份內容不同的 `stateChanged`。
- 只有繪畫者的 `drawing.hint` 會顯示完整題目。進入 `settling` 時，若本次已選題，後端以 `chat`（`kind` 為 `game`）向全房公布答案。
- 從 `awarding` 回到 `waiting` 時,`waiting` 封包裡的 `players`(分數、排名)與 `round` 已回到初始(分數為 0、`round` 為 1)。

以下範例的 `players` 以 `...` 省略。

**waiting:**

```jsonc
{ "state": "waiting", "timer": { "remainingSec": 0 }, "round": 1, "hint": "waiting", "players": [ ... ] }
```

**selecting(繪畫者收到):**

```jsonc
{
  "state": "selecting",
  "timer": { "remainingSec": 15 },
  "round": 1,
  "hint": "selecting",
  "players": [ ... ],
  "isDrawer": true,
  "wordChoices": [
    { "index": 1, "word": "apple" },
    { "index": 2, "word": "banana" },
    { "index": 3, "word": "pizza" }
  ]
}
```

**selecting(其他人收到):**

```jsonc
{
  "state": "selecting",
  "timer": { "remainingSec": 15 },
  "round": 1,
  "hint": "selecting",
  "players": [ ... ],
  "isDrawer": false,
  "drawerNickname": "小明"
}
```

**drawing(繪畫者收到):**

手動選字或 15 秒到時自動選第一個字後，繪畫者的 `hint` 都是完整題目。猜題者的 `hint` 則以底線顯示字數，例如 `_ _ _ _ _`。

```jsonc
{
  "state": "drawing",
  "timer": { "remainingSec": 60 },
  "round": 1,
  "hint": "apple",
  "players": [ ... ],
  "isDrawer": true,
  "canvas": "open"
}
```

**settling(繪畫者收到):**

```jsonc
{
  "state": "settling",
  "timer": { "remainingSec": 8 },
  "round": 1,
  "hint": "settling",
  "players": [ ... ],
  "scores": [
    { "nickname": "小華", "delta": 10 },
    { "nickname": "小明", "delta": 5 }
  ],
  "canvas": "close"
}
```

**awarding:**

```jsonc
{
  "state": "awarding",
  "timer": { "remainingSec": 10 },
  "round": 2,
  "hint": "awarding",
  "players": [ ... ],
  "ranking": [
    { "rank": 1, "nickname": "小華", "score": 40 },
    { "rank": 2, "nickname": "小明", "score": 25 }
  ]
}
```

### 5.4 updatePlayers

對象:全房間。玩家列表更新時送出,不切換狀態,任何時候都可能發生。

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| `players` | Array of Player | 每次都帶完整玩家列表,前端直接覆蓋 |

觸發時機:有人加入或離開、房主更換、答對標記、分數與排名變動。

### 5.5 updateHint

繪圖時間過半時，若題目至少有兩個字母，後端只對猜題者送出 `updateHint`，揭露一個字母。繪畫者繼續顯示完整題目。

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| `hint` | string | 新的提示文字 |

### 5.6 draw

對象:除繪畫者以外的前端。內容與 4.5 相同,是後端轉發的繪畫動作。

### 5.7 chat

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| `kind` | `room`、`game` 或 `player` | `room` 為房間訊息,`game` 為遊戲訊息,`player` 為玩家聊天 |
| `from` | string | 選填,傳送者暱稱,`kind` 為 `player` 時帶 |
| `text` | string | 訊息文字 |

```json
{ "kind": "player", "from": "Alex", "text": "Is it a pear?" }
{ "kind": "game", "text": "Sam guessed the word!" }
{ "kind": "game", "text": "answer:apple" }
{ "kind": "room", "text": "Sam left the room. Alex is now the host." }
```

---

## 6. 狀態機

### 6.1 各狀態的動作

| 狀態 | 後端送出 | 等待什麼 | 轉換條件 |
| --- | --- | --- | --- |
| 等待 | `stateChanged`(waiting,含計時器) | 房主送出 `startGame` | 收到 `startGame` 且人數 2 到 10 人,進入 selecting |
| 選題 | `stateChanged`(selecting,從本輪未畫過名單隨機抽一位繪畫者,逐人發送,含計時器) | 繪畫者送出 `selectWord` | 收到 `selectWord`,或計時器結束(自動選字),進入 drawing |
| 繪畫 | `stateChanged`(drawing,含計時器);期間轉發 `draw`,收到 `chat` 時比對答案,提示文字變動時送 `updateHint` | 計時器結束或全員答對 | 結束後進入 settling |
| 結算 | `stateChanged`(settling,含 `scores`、`canvas`、計時器、提示文字),並以 `chat`(game)廣播正確答案 | 計時器結束 | 進入判斷 |
| 頒獎 | `stateChanged`(awarding,含計時器) | 計時器結束 | 分數與輪數回到初始,回到 waiting |

### 6.2 結算後的判斷

| 條件 | 動作 | 下一步 |
| --- | --- | --- |
| 本輪名單還有人 | 抽下一位繪畫者 | selecting |
| 本輪名單已空,且目前是第 1 輪 | 進入第 2 輪,名單重新填入所有玩家(第一位可與上一輪最後一位相同) | selecting |
| 本輪名單已空,且目前是第 2 輪 | 送出頒獎 | awarding,之後分數與輪數回到初始,回到 waiting |

每次抽中的繪畫者會從本輪名單移除。

### 6.3 一場遊戲的典型時序

1. 玩家 A 送出 `createRoom`,收到 `roomJoined`(`isHost` 為 `true`),房間送出 `stateChanged`(waiting)。
2. 玩家 B、C 送出 `joinRoom`,收到 `roomJoined`(`isHost` 為 `false`),全房間收到 `updatePlayers`。
3. 房主送出 `startGame`,每位玩家收到各自的 `stateChanged`(selecting),`round` 為 1。
4. 繪畫者送出 `selectWord`(帶編號,或計時結束自動選字),全房間收到 `stateChanged`(drawing),繪畫者的封包帶 `canvas` 為 `open`。
5. 繪畫者持續送出 `draw`，其餘玩家收到轉發的 `draw`，並用 `chat` 猜答案。有人答對時全房間收到答對訊息與 `updatePlayers`。提示文字變動時，猜題者收到 `updateHint`。
6. 全員答對或計時結束,全房間收到 `stateChanged`(settling)(含加分表)與正確答案訊息,繪畫者的封包帶 `canvas` 為 `close`。
7. 後端判斷:回 selecting、進第 2 輪(selecting,`round` 為 2)或頒獎。
8. 兩輪結束後全房間收到 `stateChanged`(awarding),之後分數與輪數回到初始,回到 waiting。

---

## 7. chat 處理規則

猜題以後端處理 `chat` 時的繪畫截止時間為準。截止前答對才計分。到達或超過截止時間時，後端先結算，該訊息依結算階段的一般聊天規則處理。

| 狀態 | 傳送者 | 後端處理 |
| --- | --- | --- |
| drawing | 猜題者(尚未答對) | 比對答案。答對:廣播答對訊息(`chat` 的 `game`)給全房間,記分並送 `updatePlayers`,不廣播原文。答錯:才當普通訊息廣播。全員答對則結束 drawing |
| drawing | 繪畫者 | 不轉發,避免洩漏答案 |
| drawing | 已答對的猜題者 | 只傳給同房已答對的猜題者，包含發言者本人 |
| 其他狀態 | 任何人 | 當一般聊天,轉發給所有人 |

後端也會主動送出 `chat`:`kind` 為 `room` 的房間訊息(加入、離開、房主更換),以及 `kind` 為 `game` 的遊戲訊息(答對、正確答案等)。

---

## 8. 斷線處理

不支援斷線重連,斷線即離開房間。處理順序:先判斷是否只剩一人,再依身分處理。

| 情況 | 後端動作 |
| --- | --- |
| 等待室只剩一人 | 維持 waiting，可立即讓新玩家加入 |
| 已開局後只剩一人(優先) | 進入 awarding 並送出排名，之後重設分數與輪數，回到 waiting。若已在 awarding，沿用原倒數 |
| 任一玩家斷線 | 從「尚未畫過」名單移除;送出 `updatePlayers`(完整列表),並廣播房間訊息(`chat` 的 `room`) |
| 房主斷線 | 同上;任何狀態都立即指定其餘玩家中最早加入的人為新房主(`updatePlayers` 中該玩家的 `isHost` 為 `true`),並廣播房間訊息 |
| 繪畫者離房後仍有至少兩人 | 進入 `settling`，之後依名單與輪數推進。若畫家在選字時離房，後端以遊戲聊天公告跳過本次作畫，該次無答案、無人加分。 |

---

**目前 relay 的斷線限制**：前端可在離房前送 `{"event":"disconnect"}`，後端只清理發送者。若直接關頁或網路中斷，隊友的 relay 目前只移除該連線，不會通知遊戲後端。後端也能接收 relay 專用的外層 `{"system":"disconnect","from":"ip:port"}`，需要 relay 日後發出才能偵測非正常離線。

## 9. 本分支採用的預設

採用隊友的 ScoreService 計分與 HintService 提示。選題、繪圖、結算、頒獎暫用 15、60、8、10 秒。繪圖過半時，兩字以上的題目揭露一字。並列排名採 1、1、3。除第 3.6 節列出的錯誤碼，房號用盡時回 `ROOMS_EXHAUSTED`，格式或操作不符時依情況回 `INVALID_PACKET` 或 `INVALID_ACTION`。

### 原稿列為待確認的項目

1. 計分規則:答對者與繪畫者各加多少分。
2. 各狀態的計時器長度。
3. 提示文字的產生規則(對應後端 `HintService`),以及 `updateHint` 的觸發時機。
4. 排名並列後,下一個名次是否跳號(本文件假設跳號,例如 1、1、3)。
5. 本文件所有標示「建議」的事件名稱與欄位,與前端對齊後正式定案。
