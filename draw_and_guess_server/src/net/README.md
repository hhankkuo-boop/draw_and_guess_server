# WebSocket 通訊層

```
瀏覽器 WebSocket
  -> net.Socket
  -> Connection
  -> registerConnection handlers
  -> GameService
```

`Connection` 只處理 RFC 6455 握手、遮罩 frame、分片、ping/pong 與斷線。每條連線有唯一的 `id`，服務層可把 `Player`、`Room` 等資料放在 `conn.attachment`。回傳前端資料時使用 `conn.send("stateChanged", data)`；連線已關閉時呼叫會安全地忽略。

服務層實作 `GameService`。欄位格式已在 handlers 驗證；服務只需檢查遊戲規則。成功時由服務自行透過 `conn.send()` 回覆；規則不成立時回傳 `ErrorCode`，handlers 會送出 `error`。`onDisconnect` 每條完成握手的連線只會呼叫一次。

逐人推送狀態的做法是保留各玩家的 `Connection`，再各別呼叫：

```ts
playerConnection.send("stateChanged", {
  state: GameState.drawing,
  timer: { remainingSec: 60 },
  round: 1,
  hint: "_ _",
  players,
  isDrawer: true,
  canvas: "open",
});
```

手動驗證：先執行 `npm run dev`，再執行 `npx tsx scripts/echo-client.ts`；或在瀏覽器開發者工具執行：

```js
const ws = new WebSocket("ws://localhost:3000");
ws.onmessage = (event) => console.log(JSON.parse(event.data));
ws.onopen = () => ws.send(JSON.stringify({ event: "chat", data: { text: "hi" } }));
```

已知限制：不支援二進位 frame、壓縮、原生 TCP 用戶端或斷線重連。正式遊戲服務完成後，將 `index.ts` 的 `mockService` 換成實作 `GameService` 的服務即可。
