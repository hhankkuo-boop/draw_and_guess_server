import * as net from "node:net";
import { Connection, type ConnectionOptions } from "./Connection.js";
import { registerConnection, type GameService } from "../socket/handlers.js";

/** 可選設定僅供測試縮短心跳時間；正式 API 只需要 port 與 service。 */
export type StartServerOptions = { connection?: ConnectionOptions };

export function startServer(port: number, service: GameService, options: StartServerOptions = {}): net.Server {
    const server = net.createServer((socket) => {
        const connection = new Connection(socket, options.connection);
        registerConnection(connection, service);
    });

    // 監聽失敗只記錄，避免事件型 API 因未掛 error handler 讓 process 意外中止。
    server.on("error", (error) => console.error("WebSocket server error:", error.message));
    server.listen(port);
    return server;
}
