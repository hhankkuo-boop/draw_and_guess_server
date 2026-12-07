import assert from "node:assert/strict";
import test from "node:test";
import type { Connection } from "../net/Connection.js";
import { ErrorCode, type ServerEventMap, type ServerEventName } from "../protocol/types.js";
import { registerConnection, type GameService } from "./handlers.js";

class FakeConnection {
    onPacket?: (packet: { event: unknown; data: unknown }) => void;
    onClose?: () => void;
    readonly sent: { event: ServerEventName; data: ServerEventMap[ServerEventName] }[] = [];

    send<K extends ServerEventName>(event: K, data: ServerEventMap[K]): void {
        this.sent.push({ event, data } as { event: ServerEventName; data: ServerEventMap[ServerEventName] });
    }
}

function asConnection(connection: FakeConnection): Connection {
    return connection as unknown as Connection;
}

function createService(overrides: Partial<GameService> = {}): GameService {
    return {
        createRoom: () => undefined,
        joinRoom: () => undefined,
        startGame: () => undefined,
        selectWord: () => undefined,
        draw: () => undefined,
        chat: () => undefined,
        onDisconnect: () => undefined,
        ...overrides,
    };
}

function lastError(connection: FakeConnection): ErrorCode {
    const sent = connection.sent.at(-1);
    assert.equal(sent?.event, "error");
    return (sent.data as ServerEventMap["error"]).code;
}

test("handlers trim valid create and join payloads and keep validation out of GameService", () => {
    const connection = new FakeConnection();
    const calls: unknown[] = [];
    registerConnection(asConnection(connection), createService({
        createRoom: (_conn, data) => { calls.push(data); },
        joinRoom: (_conn, data) => { calls.push(data); },
    }));

    connection.onPacket?.({ event: "createRoom", data: { nickname: "  小明  " } });
    connection.onPacket?.({ event: "joinRoom", data: { nickname: " 小華 ", roomId: "0042" } });
    assert.deepEqual(calls, [{ nickname: "小明" }, { nickname: "小華", roomId: "0042" }]);
});

test("handlers return the documented validation errors", () => {
    const connection = new FakeConnection();
    registerConnection(asConnection(connection), createService());

    connection.onPacket?.({ event: "createRoom", data: { nickname: "   " } });
    assert.equal(lastError(connection), ErrorCode.NICKNAME_INVALID);
    connection.onPacket?.({ event: "joinRoom", data: { nickname: "小明", roomId: "12" } });
    assert.equal(lastError(connection), ErrorCode.INVALID_ROOM_ID);
    connection.onPacket?.({ event: "selectWord", data: { index: -1 } });
    assert.equal(lastError(connection), ErrorCode.INVALID_PACKET);
    connection.onPacket?.({ event: "draw", data: { type: "stroke", tool: "pen", color: "#000", size: 0, points: [] } });
    assert.equal(lastError(connection), ErrorCode.INVALID_PACKET);
    connection.onPacket?.({ event: "chat", data: { text: "  " } });
    assert.equal(lastError(connection), ErrorCode.INVALID_PACKET);
    connection.onPacket?.({ event: "unknown", data: {} });
    assert.equal(lastError(connection), ErrorCode.INVALID_PACKET);
});

test("handlers dispatch all valid event shapes and forward a service error", () => {
    const connection = new FakeConnection();
    const calls: string[] = [];
    registerConnection(asConnection(connection), createService({
        startGame: () => { calls.push("start"); },
        selectWord: (_conn, data) => { calls.push(`word:${data.index}`); },
        draw: (_conn, data) => { calls.push(data.type); },
        chat: (_conn, data) => { calls.push(`chat:${data.text}`); return ErrorCode.NOT_HOST; },
    }));

    connection.onPacket?.({ event: "startGame", data: undefined });
    connection.onPacket?.({ event: "selectWord", data: { index: 1 } });
    connection.onPacket?.({ event: "draw", data: { type: "stroke", tool: "eraser", color: "#fff", size: 3, points: [{ x: 0, y: 1 }] } });
    connection.onPacket?.({ event: "draw", data: { type: "clear" } });
    connection.onPacket?.({ event: "chat", data: { text: " hello " } });
    assert.deepEqual(calls, ["start", "word:1", "stroke", "clear", "chat:hello"]);
    assert.equal(lastError(connection), ErrorCode.NOT_HOST);
});

test("handlers contain service exceptions and call disconnect cleanup", () => {
    const connection = new FakeConnection();
    let disconnected = 0;
    registerConnection(asConnection(connection), createService({
        startGame: () => { throw new Error("service failure"); },
        onDisconnect: () => { disconnected += 1; },
    }));
    const originalError = console.error;
    console.error = () => undefined;
    try {
        assert.doesNotThrow(() => connection.onPacket?.({ event: "startGame", data: undefined }));
    } finally {
        console.error = originalError;
    }
    connection.onClose?.();
    assert.equal(disconnected, 1);
});
