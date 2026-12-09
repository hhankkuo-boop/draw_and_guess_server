import WebSocket from "ws";
import { EventManager } from "./EventManager.js";

const WS_SERVER_URL = process.env.WS_SERVER_URL ?? "ws://localhost:8765";

export class NetManager {
    static socket = new WebSocket(WS_SERVER_URL);
    static onPeerClose?: (addr: string) => void;
    static events = new EventManager();

    static {
        NetManager.socket.onopen = () => {
            console.log(`WebSocket connected (${WS_SERVER_URL})`);
        };

        NetManager.socket.onmessage = (event: WebSocket.MessageEvent) => {
            const raw = typeof event.data === "string" ? event.data : event.data.toString();
            let parsed: any;
            try {
                parsed = JSON.parse(raw);
            } catch {
                console.log("Received non-JSON message:", raw);
                return;
            }

            if (parsed?.system === "disconnect" && typeof parsed.from === "string" && !("message" in parsed)) {
                this.onPeerClose?.(parsed.from);
                return;
            }
            const message = parsed?.message;
            if (typeof parsed?.from !== "string" || typeof message?.event !== "string") {
                console.warn("Ignored malformed message:", parsed);
                return;
            }

            this.events.emit(parsed.from, message.event, message.data);
        };

        NetManager.socket.onerror = (event: WebSocket.ErrorEvent) => {
            console.error("WebSocket error:", event.message ?? event);
        };

        NetManager.socket.onclose = () => {
            console.log("WebSocket disconnected");
        };
    }

    static async send(event: string, data: any, targets: Array<string> | null): Promise<void> {
        await NetManager.waitForConnection();
        if (targets == null) {
            this.socket.send(event);
        } else {
            const jsonMsg = JSON.stringify(
                { message: { event, data }, to: targets }
            );
            this.socket.send(jsonMsg);
        }
    }

    static on<T = any>(event: string, callback: (sender: string, data: T) => void) {
        this.events.on(event, callback);
    }

    static off(event: string, callback: (sender: string, data: any) => void) {
        this.events.off(event, callback);
    }

    static close(): void {
        if (
            this.socket.readyState === WebSocket.OPEN ||
            this.socket.readyState === WebSocket.CONNECTING
        ) {
            this.socket.close();
        }
    }

    private static async waitForConnection(): Promise<void> {
        const socket = NetManager.socket;

        if (!socket) {
            throw new Error("WebSocket not initialized");
        }

        if (socket.readyState === WebSocket.OPEN) {
            return;
        }

        if (socket.readyState === WebSocket.CLOSED ||
            socket.readyState === WebSocket.CLOSING) {
            throw new Error("WebSocket is closed");
        }

        await new Promise<void>((resolve, reject) => {
            socket.addEventListener("open", () => resolve(), { once: true });

            socket.addEventListener("error", () => {
                reject(new Error("WebSocket connection failed"));
            }, { once: true });

            socket.addEventListener("close", () => {
                reject(new Error("WebSocket closed before connection"));
            }, { once: true });
        });
    }
}
