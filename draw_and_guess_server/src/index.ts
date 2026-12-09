import { NetManager } from "./socket/NetManager.js";
import { GameHandlers } from "./socket/handlers.js";
import { ClientEvent } from "./protocol/events.js";

const handlers = new GameHandlers((addr, event, data) => {
    NetManager.send(event, data, [addr]).catch(err => console.error("Relay send failed:", err));
});
for (const event of Object.values(ClientEvent)) {
    NetManager.on(event, (sender, data) => handlers.receive(sender, event, data));
}
NetManager.on("Hello!", (sender, data) => {
    NetManager.send("Hello, Too!", data, [sender]).catch(console.error);
});
// A client may explicitly leave only its own session. Abrupt closes require a relay notification.
NetManager.on("disconnect", sender => handlers.disconnect(sender));
NetManager.onPeerClose = sender => handlers.disconnect(sender);
NetManager.socket.addEventListener("close", () => handlers.close());
NetManager.send("!Register Server", null, null).catch(err => console.error("Relay registration failed:", err.message));
process.once("SIGINT", () => NetManager.close());
process.once("SIGTERM", () => NetManager.close());
