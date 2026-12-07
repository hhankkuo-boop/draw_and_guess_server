import assert from "node:assert/strict";
import test from "node:test";
import {
    buildHandshakeResponse,
    computeAcceptKey,
    encodeFrame,
    FrameDecoder,
    MAX_MESSAGE_BYTES,
    parseHandshake,
} from "./websocket.js";

function maskedFrame(opcode: number, payload: Buffer, fin = true): Buffer {
    const mask = Buffer.from([0x12, 0x34, 0x56, 0x78]);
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

test("RFC 6455 handshake helpers accept a valid browser request", () => {
    const key = "dGhlIHNhbXBsZSBub25jZQ==";
    assert.equal(computeAcceptKey(key), "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=");

    const parsed = parseHandshake(
        `GET /game HTTP/1.1\r\nhOsT: example.test\r\nUpGrAdE: WebSocket\r\nConnection: keep-alive, Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${key}\r\n\r\n`,
    );
    assert.deepEqual(parsed, { ok: true, key });
    assert.match(buildHandshakeResponse(key), /^HTTP\/1\.1 101 Switching Protocols\r\n/);
    assert.match(buildHandshakeResponse(key), /Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK\+xOo=\r\n\r\n$/);
    assert.deepEqual(parseHandshake("POST / HTTP/1.1\r\n\r\n"), { ok: false });
});

test("encodeFrame uses each RFC payload-length boundary", () => {
    const cases = [0, 125, 126, 65_535, 65_536];
    for (const length of cases) {
        const frame = encodeFrame(0x1, Buffer.alloc(length));
        assert.equal(frame[0], 0x81);
        if (length < 126) assert.equal(frame[1], length);
        else if (length <= 0xffff) {
            assert.equal(frame[1], 126);
            assert.equal(frame.readUInt16BE(2), length);
        } else {
            assert.equal(frame[1], 127);
            assert.equal(frame.readBigUInt64BE(2), BigInt(length));
        }
    }
});

test("FrameDecoder handles split chunks, coalesced frames, masking, and Chinese text", () => {
    const frame = maskedFrame(0x1, Buffer.from("你好 WebSocket", "utf8"));
    const decoder = new FrameDecoder();
    const events = [];
    for (const byte of frame) events.push(...decoder.push(Buffer.from([byte])));
    assert.deepEqual(events, [{ type: "message", data: "你好 WebSocket" }]);

    const combined = Buffer.concat([
        maskedFrame(0x1, Buffer.from("first")),
        maskedFrame(0x1, Buffer.from("second")),
    ]);
    assert.deepEqual(new FrameDecoder().push(combined), [
        { type: "message", data: "first" },
        { type: "message", data: "second" },
    ]);
});

test("FrameDecoder reassembles fragments before UTF-8 decoding", () => {
    const encoded = Buffer.from("臺灣", "utf8");
    const decoder = new FrameDecoder();
    assert.deepEqual(decoder.push(maskedFrame(0x1, encoded.subarray(0, 2), false)), []);
    assert.deepEqual(decoder.push(maskedFrame(0x0, encoded.subarray(2), true)), [
        { type: "message", data: "臺灣" },
    ]);
});

test("FrameDecoder reports WebSocket protocol violations without allocating oversized payloads", () => {
    assert.deepEqual(new FrameDecoder().push(Buffer.from([0x81, 0x00])), [{ type: "error", closeCode: 1002 }]);
    assert.deepEqual(new FrameDecoder().push(maskedFrame(0x2, Buffer.from([1]))), [{ type: "error", closeCode: 1003 }]);
    assert.deepEqual(new FrameDecoder().push(Buffer.from([0xc1, 0x80, 0, 0, 0, 0])), [{ type: "error", closeCode: 1002 }]);
    assert.deepEqual(new FrameDecoder().push(maskedFrame(0x9, Buffer.alloc(0), false)), [{ type: "error", closeCode: 1002 }]);

    const tooLarge = Buffer.alloc(14);
    tooLarge[0] = 0x81;
    tooLarge[1] = 0xff;
    tooLarge.writeBigUInt64BE(BigInt(MAX_MESSAGE_BYTES + 1), 2);
    assert.deepEqual(new FrameDecoder().push(tooLarge), [{ type: "error", closeCode: 1009 }]);
});

test("FrameDecoder exposes ping, pong, and close control frames", () => {
    const decoder = new FrameDecoder();
    assert.deepEqual(decoder.push(maskedFrame(0x9, Buffer.from("keepalive"))), [
        { type: "ping", payload: Buffer.from("keepalive") },
    ]);
    assert.deepEqual(decoder.push(maskedFrame(0xa, Buffer.alloc(0))), [{ type: "pong" }]);
    const close = Buffer.alloc(2);
    close.writeUInt16BE(1000, 0);
    assert.deepEqual(decoder.push(maskedFrame(0x8, close)), [{ type: "close", code: 1000 }]);
});
