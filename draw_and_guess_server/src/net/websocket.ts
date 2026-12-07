import { createHash } from "node:crypto";

const WEBSOCKET_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
export const MAX_MESSAGE_BYTES = 1024 * 1024;

export type DecodedFrame =
    | { type: "message"; data: string }
    | { type: "ping"; payload: Buffer }
    | { type: "pong" }
    | { type: "close"; code?: number }
    | { type: "error"; closeCode: 1002 | 1003 | 1009 };

type ParsedFrame = { consumed: number; fin: boolean; opcode: number; payload: Buffer };
type FrameReadResult = ParsedFrame | { error: DecodedFrame & { type: "error" } };

export function computeAcceptKey(key: string): string {
    return createHash("sha1").update(`${key}${WEBSOCKET_GUID}`).digest("base64");
}

/** 僅接受瀏覽器發出的 RFC 6455 Upgrade 請求，避免把一般 TCP 當成 WebSocket。 */
export function parseHandshake(header: string): { ok: true; key: string } | { ok: false } {
    const lines = header.split("\r\n");
    const requestLine = lines.shift();
    if (!requestLine || !/^GET\s+\S+\s+HTTP\/1\.1$/i.test(requestLine)) {
        return { ok: false };
    }

    const headers = new Map<string, string[]>();
    for (const line of lines) {
        if (!line) continue;
        const colon = line.indexOf(":");
        if (colon <= 0) return { ok: false };
        const name = line.slice(0, colon).trim().toLowerCase();
        const value = line.slice(colon + 1).trim();
        const values = headers.get(name) ?? [];
        values.push(value);
        headers.set(name, values);
    }

    const upgrade = headers.get("upgrade")?.some((value) => value.toLowerCase() === "websocket");
    const connection = headers
        .get("connection")
        ?.some((value) => value.split(",").some((token) => token.trim().toLowerCase() === "upgrade"));
    const version = headers.get("sec-websocket-version")?.some((value) => value === "13");
    const key = headers.get("sec-websocket-key")?.find((value) => value.length > 0);

    return upgrade && connection && version && key ? { ok: true, key } : { ok: false };
}

export function buildHandshakeResponse(key: string): string {
    return [
        "HTTP/1.1 101 Switching Protocols",
        "Upgrade: websocket",
        "Connection: Upgrade",
        `Sec-WebSocket-Accept: ${computeAcceptKey(key)}`,
        "",
        "",
    ].join("\r\n");
}

/** 伺服器送出的 frame 不能遮罩；長度使用 BigInt 避免 64 位元截斷。 */
export function encodeFrame(opcode: number, payload: Buffer): Buffer {
    if (!Number.isInteger(opcode) || opcode < 0 || opcode > 0x0f) {
        throw new RangeError("WebSocket opcode must fit in four bits");
    }

    const payloadLength = payload.length;
    if (payloadLength < 126) {
        return Buffer.concat([Buffer.from([0x80 | opcode, payloadLength]), payload]);
    }
    if (payloadLength <= 0xffff) {
        const header = Buffer.allocUnsafe(4);
        header[0] = 0x80 | opcode;
        header[1] = 126;
        header.writeUInt16BE(payloadLength, 2);
        return Buffer.concat([header, payload]);
    }

    const header = Buffer.allocUnsafe(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(payloadLength), 2);
    return Buffer.concat([header, payload]);
}

/**
 * 累積 TCP chunks 並逐 frame 解碼。所有錯誤以事件回報，讓 Connection 只中斷
 * 出問題的客戶端，而不會讓 net server 的事件迴圈拋出未捕捉例外。
 */
export class FrameDecoder {
    private buffered: Buffer<ArrayBufferLike> = Buffer.alloc(0);
    private fragments: Buffer[] = [];
    private fragmentBytes = 0;
    private isFragmented = false;

    push(chunk: Buffer): DecodedFrame[] {
        if (chunk.length === 0) return [];
        this.buffered = this.buffered.length === 0 ? chunk : Buffer.concat([this.buffered, chunk]);
        const events: DecodedFrame[] = [];

        while (true) {
            const parsed = this.tryReadFrame();
            if (!parsed) break;
            if ("error" in parsed) {
                events.push(parsed.error);
                this.resetFragments();
                this.buffered = Buffer.alloc(0);
                break;
            }
            this.buffered = this.buffered.subarray(parsed.consumed);
            const event = this.decodeFrame(parsed.fin, parsed.opcode, parsed.payload);
            if (!event) continue;
            events.push(event);
            if (event.type === "error") {
                this.resetFragments();
                this.buffered = Buffer.alloc(0);
                break;
            }
        }
        return events;
    }

    private tryReadFrame(): FrameReadResult | undefined {
        if (this.buffered.length < 2) return undefined;

        const first = this.buffered[0];
        const second = this.buffered[1];
        if ((first & 0x70) !== 0) return this.protocolErrorFrame();

        const fin = (first & 0x80) !== 0;
        const opcode = first & 0x0f;
        const isControl = (opcode & 0x08) !== 0;
        if (![0x0, 0x1, 0x2, 0x8, 0x9, 0xa].includes(opcode)) return this.protocolErrorFrame();
        if ((second & 0x80) === 0) return this.protocolErrorFrame();

        let offset = 2;
        let payloadLength = BigInt(second & 0x7f);
        if (payloadLength === 126n) {
            if (this.buffered.length < offset + 2) return undefined;
            payloadLength = BigInt(this.buffered.readUInt16BE(offset));
            offset += 2;
        } else if (payloadLength === 127n) {
            if (this.buffered.length < offset + 8) return undefined;
            payloadLength = this.buffered.readBigUInt64BE(offset);
            offset += 8;
        }

        if (isControl && (!fin || payloadLength > 125n)) return this.protocolErrorFrame();
        if (!isControl && payloadLength > BigInt(MAX_MESSAGE_BYTES)) return this.tooLargeFrame();

        // 長度已先受上限保護，才轉成 Number 與讀取 payload，避免惡意 64 位元配置。
        const length = Number(payloadLength);
        const maskOffset = offset;
        offset += 4;
        if (this.buffered.length < offset + length) return undefined;

        const mask = this.buffered.subarray(maskOffset, maskOffset + 4);
        const payload = Buffer.from(this.buffered.subarray(offset, offset + length));
        for (let index = 0; index < payload.length; index += 1) {
            payload[index] ^= mask[index % 4];
        }

        return { consumed: offset + length, fin, opcode, payload };
    }

    private decodeFrame(fin: boolean, opcode: number, payload: Buffer): DecodedFrame | undefined {
        if (opcode === 0x8) {
            if (payload.length === 1) return { type: "error", closeCode: 1002 };
            return { type: "close", code: payload.length >= 2 ? payload.readUInt16BE(0) : undefined };
        }
        if (opcode === 0x9) return { type: "ping", payload };
        if (opcode === 0xa) return { type: "pong" };
        if (opcode === 0x2) return { type: "error", closeCode: 1003 };

        if (opcode === 0x0) {
            if (!this.isFragmented) return { type: "error", closeCode: 1002 };
            if (!this.appendFragment(payload)) return { type: "error", closeCode: 1009 };
            if (!fin) return undefined;
            const message = Buffer.concat(this.fragments).toString("utf8");
            this.resetFragments();
            return { type: "message", data: message };
        }

        if (opcode !== 0x1 || this.isFragmented) return { type: "error", closeCode: 1002 };
        if (fin) return { type: "message", data: payload.toString("utf8") };
        this.isFragmented = true;
        if (!this.appendFragment(payload)) return { type: "error", closeCode: 1009 };
        return undefined;
    }

    private appendFragment(payload: Buffer): boolean {
        if (this.fragmentBytes + payload.length > MAX_MESSAGE_BYTES) return false;
        this.fragments.push(payload);
        this.fragmentBytes += payload.length;
        return true;
    }

    private resetFragments(): void {
        this.fragments = [];
        this.fragmentBytes = 0;
        this.isFragmented = false;
    }

    private protocolErrorFrame(): FrameReadResult {
        return { error: { type: "error", closeCode: 1002 } };
    }

    private tooLargeFrame(): FrameReadResult {
        return { error: { type: "error", closeCode: 1009 } };
    }
}
