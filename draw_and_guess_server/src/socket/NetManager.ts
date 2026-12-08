import { EventManager } from "./EventManager.js";

export class NetManager {
    static socket = new WebSocket("ws://localhost:8765");
    static events = new EventManager();

    static {
        NetManager.socket.onopen = () => {
            console.log("WebSocket connected");
        };

        NetManager.socket.onmessage = (event: MessageEvent) => {
            const parsed = JSON.parse(event.data);
            console.log("Received:", parsed);
            const message = parsed.message;
            this.events.emit(parsed.from, message.event, message.data);
        };

        NetManager.socket.onerror = (event: Event) => {
            console.error("WebSocket error:", event);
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
            )
            console.log("Send:", jsonMsg);
            this.socket.send(jsonMsg);
        }
    }

    static on<T = any>(event: string, callback: (sender: string, data: T) => void) {
        this.events.on(event, callback);
    }

    static off(event: string, callback: (sender: string, data: any) => void) {
        this.events.off(event, callback);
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
