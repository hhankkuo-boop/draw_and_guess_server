import assert from "node:assert/strict";
import { once } from "node:events";
import * as net from "node:net";
import test from "node:test";
import type { Connection } from "./Connection.js";
import { startServer, type StartServerOptions } from "./server.js";
import type {
    ChatPayload,
    CreateRoomPayload,
    DrawPayload,
    JoinRoomPayload,
    SelectWordPayload,
} from "../protocol/types.js";
import type { GameService } from "../socket/handlers.js";

type ServerFrame = { opcode: number; payload: Buffer };

class RawWebSocketClient {
    private buffered: Buffer<ArrayBufferLike> = Buffer.alloc(0);
    private closed = false;
    private readonly listeners: (() => void)[] = [];

    private constructor(readonly socket: net.Socket) {
        socket.on("data", (chunk: Buffer) => {
            this.buffered = this.buffered.length === 0 ? chunk : Buffer.concat([this.buffered, chunk]);
            this.notify();
        });
        socket.on("error", () => this.notify());
        socket.once("close", () => {
            this.closed = true;
            this.notify();
        });
    }

    static async connect(port: number): Promise<RawWebSocketClient> {
        const socket = net.createConnection({ host: "127.0.0.1", port });
        await once(socket, "connect");
        return new RawWebSocketClient(socket);
    }

    async handshake(request: Buffer = Buffer.from(handshakeRequest())): Promise<void> {
        this.socket.write(request);
        await this.waitForHandshake();
    }

    async waitForHandshake(): Promise<void> {
        const response = await this.waitFor(() => this.takeHandshake());
        assert.match(response, /^HTTP\/1\.1 101 Switching Protocols\r\n/);
    }

    async nextFrame(): Promise<ServerFrame> {
        return this.waitFor(() => this.takeFrame());
    }

    async waitClosed(): Promise<void> {
        await this.waitFor(() => (this.closed ? true : undefined));
    }

    destroy(): void {
        this.socket.destroy();
    }

    private takeHandshake(): string | undefined {
        const end = this.buffered.indexOf("\r\n\r\n");
        if (end === -1) return undefined;
        const header = this.buffered.subarray(0, end + 4).toString("latin1");
        this.buffered = this.buffered.subarray(end + 4);
        return header;
    }

    private takeFrame(): ServerFrame | undefined {
        if (this.buffered.length < 2) return undefined;
        const second = this.buffered[1];
        if ((second & 0x80) !== 0) throw new Error("server frames must not be masked");
        let offset = 2;
        let length = BigInt(second & 0x7f);
        if (length === 126n) {
            if (this.buffered.length < 4) return undefined;
            length = BigInt(this.buffered.readUInt16BE(2));
            offset = 4;
        } else if (length === 127n) {
            if (this.buffered.length < 10) return undefined;
            length = this.buffered.readBigUInt64BE(2);
            offset = 10;
        }
        if (length > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("test frame is too large");
        const numberLength = Number(length);
        if (this.buffered.length < offset + numberLength) return undefined;
        const frame = {
            opcode: this.buffered[0] & 0x0f,
            payload: Buffer.from(this.buffered.subarray(offset, offset + numberLength)),
        };
        this.buffered = this.buffered.subarray(offset + numberLength);
        return frame;
    }

    private async waitFor<T>(reader: () => T | undefined, timeoutMs = 2_000): Promise<T> {
        const value = reader();
        if (value !== undefined) return value;
        if (this.closed) throw new Error("socket closed before expected data arrived");
        await new Promise<void>((resolve, reject) => {
            const timeout = setTimeout(() => reject(new Error("timed out waiting for server data")), timeoutMs);
            this.listeners.push(() => {
                clearTimeout(timeout);
                resolve();
            });
        });
        return this.waitFor(reader, timeoutMs);
    }

    private notify(): void {
        const listeners = this.listeners.splice(0);
        for (const listener of listeners) listener();
    }
}

function handshakeRequest(): string {
    return [
        "GET / HTTP/1.1",
        "Host: localhost",
        "Upgrade: websocket",
        "Connection: Upgrade",
        "Sec-WebSocket-Version: 13",
        "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==",
        "",
        "",
    ].join("\r\n");
}

function clientFrame(value: unknown): Buffer {
    const payload = Buffer.from(JSON.stringify(value), "utf8");
    return maskedFrame(0x1, payload);
}

function maskedFrame(opcode: number, payload: Buffer, fin = true): Buffer {
    const mask = Buffer.from([9, 8, 7, 6]);
    let header: Buffer;
    if (payload.length < 126) {
        header = Buffer.from([(fin ? 0x80 : 0) | opcode, 0x80 | payload.length]);
    } else if (payload.length <= 0xffff) {
        header = Buffer.alloc(4);
        header[0] = (fin ? 0x80 : 0) | opcode;
        header[1] = 0x80 | 126;
        header.writeUInt16BE(payload.length, 2);
    } else {
        header = Buffer.alloc(10);
        header[0] = (fin ? 0x80 : 0) | opcode;
        header[1] = 0x80 | 127;
        header.writeBigUInt64BE(BigInt(payload.length), 2);
    }
    const masked = Buffer.from(payload);
    for (let index = 0; index < masked.length; index += 1) masked[index] ^= mask[index % 4];
    return Buffer.concat([header, mask, masked]);
}

function closePayload(code: number): Buffer {
    const payload = Buffer.alloc(2);
    payload.writeUInt16BE(code, 0);
    return payload;
}

function decodeJson(frame: ServerFrame): { event: string; data: unknown } {
    assert.equal(frame.opcode, 0x1);
    return JSON.parse(frame.payload.toString("utf8")) as { event: string; data: unknown };
}

function createService(overrides: Partial<GameService> = {}): GameService {
    return {
        createRoom: (conn: Connection, data: CreateRoomPayload) => {
            conn.send("roomJoined", {
                roomId: "0001",
                isHost: true,
                players: [{ nickname: `${data.nickname}你`, isHost: true, isDrawer: false, hasGuessed: false, score: 0, rank: 1 }],
            });
        },
        joinRoom: (conn: Connection, data: JoinRoomPayload) => {
            conn.send("roomJoined", {
                roomId: data.roomId,
                isHost: false,
                players: [{ nickname: `${data.nickname}你`, isHost: false, isDrawer: false, hasGuessed: false, score: 0, rank: 1 }],
            });
        },
        startGame: () => undefined,
        selectWord: (_conn: Connection, _data: SelectWordPayload) => undefined,
        draw: (_conn: Connection, _data: DrawPayload) => undefined,
        chat: (conn: Connection, data: ChatPayload) => conn.send("chat", { kind: "player", from: "tester", text: data.text }),
        onDisconnect: () => undefined,
        ...overrides,
    };
}

async function withServer(
    action: (port: number) => Promise<void>,
    service = createService(),
    options: StartServerOptions = {},
): Promise<void> {
    const server = startServer(0, service, options);
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    try {
        await action(address.port);
    } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
    }
}

test("server completes a WebSocket handshake and dispatches createRoom", async () => {
    await withServer(async (port) => {
        const client = await RawWebSocketClient.connect(port);
        try {
            await client.handshake();
            client.socket.write(clientFrame({ event: "createRoom", data: { nickname: "小明" } }));
            const packet = decodeJson(await client.nextFrame());
            assert.equal(packet.event, "roomJoined");
            assert.equal((packet.data as { roomId: string }).roomId, "0001");
        } finally {
            client.destroy();
        }
    });
});

test("server retains split handshake bytes and a frame glued to the handshake", async () => {
    await withServer(async (port) => {
        const client = await RawWebSocketClient.connect(port);
        try {
            const request = Buffer.from(handshakeRequest());
            const split = 17;
            client.socket.write(request.subarray(0, split));
            client.socket.write(Buffer.concat([request.subarray(split), clientFrame({ event: "createRoom", data: { nickname: "臺灣" } })]));
            await client.waitForHandshake();
            const response = await client.nextFrame();
            const packet = decodeJson(response);
            assert.equal(packet.event, "roomJoined");
        } finally {
            client.destroy();
        }
    });
});

test("bad JSON and unknown events return INVALID_PACKET while the connection remains usable", async () => {
    await withServer(async (port) => {
        const client = await RawWebSocketClient.connect(port);
        try {
            await client.handshake();
            client.socket.write(maskedFrame(0x1, Buffer.from("not json")));
            let packet = decodeJson(await client.nextFrame());
            assert.deepEqual(packet, { event: "error", data: { code: "INVALID_PACKET" } });
            client.socket.write(clientFrame({ event: "notAnEvent", data: {} }));
            packet = decodeJson(await client.nextFrame());
            assert.deepEqual(packet, { event: "error", data: { code: "INVALID_PACKET" } });
            client.socket.write(clientFrame({ event: "chat", data: { text: "still open" } }));
            assert.equal(decodeJson(await client.nextFrame()).event, "chat");
        } finally {
            client.destroy();
        }
    });
});

test("protocol violations close only the bad client with RFC close codes", async () => {
    await withServer(async (port) => {
        const unmasked = await RawWebSocketClient.connect(port);
        const oversized = await RawWebSocketClient.connect(port);
        try {
            await unmasked.handshake();
            unmasked.socket.write(Buffer.from([0x81, 0x00]));
            const unmaskedClose = await unmasked.nextFrame();
            assert.equal(unmaskedClose.opcode, 0x8);
            assert.equal(unmaskedClose.payload.readUInt16BE(0), 1002);

            await oversized.handshake();
            const header = Buffer.alloc(14);
            header[0] = 0x81;
            header[1] = 0xff;
            header.writeBigUInt64BE(1_048_577n, 2);
            oversized.socket.write(header);
            const oversizedClose = await oversized.nextFrame();
            assert.equal(oversizedClose.opcode, 0x8);
            assert.equal(oversizedClose.payload.readUInt16BE(0), 1009);
        } finally {
            unmasked.destroy();
            oversized.destroy();
        }
    });
});

test("close, ping/pong, malformed initial TCP data, and disconnect cleanup are isolated", async () => {
    let disconnects = 0;
    await withServer(async (port) => {
        const client = await RawWebSocketClient.connect(port);
        const invalid = await RawWebSocketClient.connect(port);
        try {
            await client.handshake();
            client.socket.write(maskedFrame(0x9, Buffer.from("hello")));
            const pong = await client.nextFrame();
            assert.deepEqual(pong, { opcode: 0xa, payload: Buffer.from("hello") });

            client.socket.write(maskedFrame(0x8, closePayload(1000)));
            const close = await client.nextFrame();
            assert.equal(close.opcode, 0x8);
            await client.waitClosed();

            invalid.socket.write(Buffer.from("NOPE"));
            await invalid.waitClosed();
        } finally {
            client.destroy();
            invalid.destroy();
        }
    }, createService({ onDisconnect: () => { disconnects += 1; } }));
    assert.equal(disconnects, 1);
});

test("heartbeat removes a client that does not reply with pong", async () => {
    await withServer(async (port) => {
        const client = await RawWebSocketClient.connect(port);
        try {
            await client.handshake();
            const ping = await client.nextFrame();
            assert.equal(ping.opcode, 0x9);
            await client.waitClosed();
        } finally {
            client.destroy();
        }
    }, createService(), { connection: { heartbeatIntervalMs: 20, pongTimeoutMs: 20 } });
});

test("50 concurrent clients can each send 100 chat messages", async () => {
    await withServer(async (port) => {
        const clients = await Promise.all(Array.from({ length: 50 }, () => RawWebSocketClient.connect(port)));
        try {
            await Promise.all(clients.map((client) => client.handshake()));
            await Promise.all(clients.map(async (client, clientIndex) => {
                for (let messageIndex = 0; messageIndex < 100; messageIndex += 1) {
                    client.socket.write(clientFrame({ event: "chat", data: { text: `${clientIndex}-${messageIndex}` } }));
                }
                for (let messageIndex = 0; messageIndex < 100; messageIndex += 1) {
                    const packet = decodeJson(await client.nextFrame());
                    assert.equal(packet.event, "chat");
                }
            }));
        } finally {
            clients.forEach((client) => client.destroy());
        }
    });
});
