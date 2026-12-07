import { randomUUID } from "node:crypto";
import type net from "node:net";
import type { ServerEventMap, ServerEventName } from "../protocol/types.js";
import { ErrorCode } from "../protocol/types.js";
import { buildHandshakeResponse, encodeFrame, FrameDecoder, parseHandshake } from "./websocket.js";

const HANDSHAKE_LIMIT_BYTES = 8 * 1024;

export type ConnectionOptions = {
    heartbeatIntervalMs?: number;
    pongTimeoutMs?: number;
};

/**
 * 將一條 net.Socket 封裝成安全的 WebSocket 連線。它只了解封包與生命週期，
 * 不了解玩家、房間或遊戲狀態，讓規則能留在服務層。
 */
export class Connection {
    readonly id = randomUUID();
    attachment?: unknown;
    onPacket?: (packet: { event: unknown; data: unknown }) => void;
    onClose?: () => void;

    private readonly decoder = new FrameDecoder();
    private readonly heartbeatIntervalMs: number;
    private readonly pongTimeoutMs: number;
    private handshakeBuffer: Buffer<ArrayBufferLike> = Buffer.alloc(0);
    private heartbeat?: NodeJS.Timeout;
    private pongDeadline?: NodeJS.Timeout;
    private opened = false;
    private closed = false;
    private awaitingPong = false;

    constructor(
        private readonly socket: net.Socket,
        options: ConnectionOptions = {},
    ) {
        this.heartbeatIntervalMs = options.heartbeatIntervalMs ?? 25_000;
        this.pongTimeoutMs = options.pongTimeoutMs ?? 10_000;

        socket.setNoDelay(true);
        socket.on("data", (chunk: Buffer) => this.handleData(chunk));
        socket.on("error", (error) => {
            console.error(`Connection ${this.id} socket error:`, error.message);
            socket.destroy();
        });
        socket.once("close", () => this.finish());
    }

    get isOpen(): boolean {
        return this.opened && !this.closed && !this.socket.destroyed;
    }

    send<K extends ServerEventName>(event: K, data: ServerEventMap[K]): void {
        if (!this.isOpen) return;
        const payload = Buffer.from(JSON.stringify({ event, data }), "utf8");
        this.writeFrame(0x1, payload);
    }

    close(code = 1000): void {
        if (this.closed) return;
        if (this.isOpen) {
            const payload = Buffer.allocUnsafe(2);
            payload.writeUInt16BE(code, 0);
            this.writeFrame(0x8, payload);
        }
        this.socket.end();
    }

    private handleData(chunk: Buffer): void {
        if (this.closed) return;
        if (!this.opened) {
            this.handleHandshakeData(chunk);
            return;
        }
        this.handleFrames(chunk);
    }

    private handleHandshakeData(chunk: Buffer): void {
        this.handshakeBuffer = this.handshakeBuffer.length === 0
            ? chunk
            : Buffer.concat([this.handshakeBuffer, chunk]);

        if (this.handshakeBuffer.length >= 4 && !this.handshakeBuffer.subarray(0, 4).equals(Buffer.from("GET "))) {
            this.socket.destroy();
            return;
        }

        const headerEnd = this.handshakeBuffer.indexOf("\r\n\r\n");
        if (headerEnd === -1) {
            if (this.handshakeBuffer.length > HANDSHAKE_LIMIT_BYTES) this.rejectHandshake(431);
            return;
        }
        if (headerEnd + 4 > HANDSHAKE_LIMIT_BYTES) {
            this.rejectHandshake(431);
            return;
        }

        const header = this.handshakeBuffer.subarray(0, headerEnd + 4).toString("latin1");
        const remaining = this.handshakeBuffer.subarray(headerEnd + 4);
        this.handshakeBuffer = Buffer.alloc(0);
        const parsed = parseHandshake(header);
        if (!parsed.ok) {
            this.rejectHandshake(400);
            return;
        }

        this.opened = true;
        this.safeWrite(Buffer.from(buildHandshakeResponse(parsed.key), "utf8"));
        this.startHeartbeat();
        if (remaining.length > 0) this.handleFrames(remaining);
    }

    private rejectHandshake(status: 400 | 431): void {
        const reason = status === 431 ? "Request Header Fields Too Large" : "Bad Request";
        this.safeWrite(Buffer.from(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\n\r\n`, "utf8"));
        this.socket.end();
    }

    private handleFrames(chunk: Buffer): void {
        for (const event of this.decoder.push(chunk)) {
            if (event.type === "message") {
                this.handleMessage(event.data);
            } else if (event.type === "ping") {
                this.writeFrame(0xA, event.payload);
            } else if (event.type === "pong") {
                this.recordPong();
            } else if (event.type === "close") {
                if (this.isOpen) {
                    const payload = event.code === undefined ? Buffer.alloc(0) : this.closePayload(event.code);
                    this.writeFrame(0x8, payload);
                }
                this.socket.end();
            } else {
                this.close(event.closeCode);
            }
        }
    }

    private handleMessage(text: string): void {
        let value: unknown;
        try {
            value = JSON.parse(text);
        } catch {
            this.send("error", { code: ErrorCode.INVALID_PACKET });
            return;
        }

        if (typeof value !== "object" || value === null || Array.isArray(value)) {
            this.send("error", { code: ErrorCode.INVALID_PACKET });
            return;
        }

        const packet = value as { event?: unknown; data?: unknown };
        try {
            this.onPacket?.({ event: packet.event, data: packet.data });
        } catch (error) {
            // 使用者提供的服務層不得讓單一封包終止 server。
            console.error(`Connection ${this.id} packet callback failed:`, error);
        }
    }

    private startHeartbeat(): void {
        this.heartbeat = setInterval(() => {
            if (!this.isOpen) return;
            this.awaitingPong = true;
            this.writeFrame(0x9, Buffer.alloc(0));
            this.pongDeadline = setTimeout(() => {
                if (this.awaitingPong) this.socket.destroy();
            }, this.pongTimeoutMs);
        }, this.heartbeatIntervalMs);
    }

    private recordPong(): void {
        this.awaitingPong = false;
        if (this.pongDeadline) clearTimeout(this.pongDeadline);
        this.pongDeadline = undefined;
    }

    private writeFrame(opcode: number, payload: Buffer): void {
        this.safeWrite(encodeFrame(opcode, payload));
    }

    private safeWrite(data: Buffer): void {
        if (this.socket.destroyed || this.closed) return;
        try {
            this.socket.write(data);
        } catch {
            this.socket.destroy();
        }
    }

    private closePayload(code: number): Buffer {
        const payload = Buffer.allocUnsafe(2);
        payload.writeUInt16BE(code, 0);
        return payload;
    }

    private finish(): void {
        if (this.closed) return;
        this.closed = true;
        if (this.heartbeat) clearInterval(this.heartbeat);
        if (this.pongDeadline) clearTimeout(this.pongDeadline);
        if (this.opened) {
            try {
                this.onClose?.();
            } catch (error) {
                console.error(`Connection ${this.id} close callback failed:`, error);
            }
        }
    }
}
