/**
 * 啟動後端邏輯服務。負責人:郭奇翰
 *
 * 環境變數:
 *   WS_SERVER_URL  底層 WebSocket Relay Server 位址,預設 ws://localhost:8765
 */
import { registerHandlers } from "./socket/handlers.js";
import { NetManager } from "./socket/NetManager.js";

registerHandlers();

NetManager.send("!Register Server", null, null).catch((err) => {
    console.error("Failed to register server:", err instanceof Error ? err.message : err);
});

// 優雅關閉
function shutdown(): void {
    console.log("Shutting down...");
    NetManager.close();
    process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
