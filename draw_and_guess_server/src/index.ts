/**
 * 啟動 server。負責人:郭奇翰
 *
 * 環境變數:
 *   PORT          監聽埠號,預設 3000
 *   CORS_ORIGIN   允許的前端網址,預設 "*"(開發用)。例如 http://localhost:5173
 */
import { registerHandlers } from "./socket/handlers.js";
import { NetManager } from "./socket/NetManager.js";

NetManager.send("!Register Server", null, null);
registerHandlers();

// 優雅關閉
function shutdown(): void {
    console.log("Shutting down...");
}
