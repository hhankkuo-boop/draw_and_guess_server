import { startServer } from "./net/server.js";
import { mockService } from "./socket/mockService.js";

const port = Number(process.env.PORT ?? 3000);
const server = startServer(port, mockService);

server.on("listening", () => console.log(`WebSocket server listening on :${port}`));

function shutdown(): void {
    server.close(() => process.exit(0));
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
