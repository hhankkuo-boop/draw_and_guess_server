import type { Connection } from "../net/Connection.js";
import {
    ErrorCode,
    isClientEventName,
    type ChatPayload,
    type CreateRoomPayload,
    type DrawPayload,
    type JoinRoomPayload,
    type SelectWordPayload,
} from "../protocol/types.js";

/**
 * 遊戲服務的交接介面。通訊層只做封包驗證與轉派，絕不在這裡判斷房主、
 * 人數或目前回合，讓遊戲規則可以獨立替換與測試。
 */
export interface GameService {
    createRoom(conn: Connection, data: CreateRoomPayload): ErrorCode | void;
    joinRoom(conn: Connection, data: JoinRoomPayload): ErrorCode | void;
    startGame(conn: Connection): ErrorCode | void;
    selectWord(conn: Connection, data: SelectWordPayload): ErrorCode | void;
    draw(conn: Connection, data: DrawPayload): ErrorCode | void;
    chat(conn: Connection, data: ChatPayload): ErrorCode | void;
    onDisconnect(conn: Connection): void;
}

export function registerConnection(conn: Connection, service: GameService): void {
    conn.onPacket = ({ event, data }) => {
        if (!isClientEventName(event)) {
            invalidPacket(conn);
            return;
        }

        try {
            switch (event) {
                case "createRoom": {
                    const nickname = isRecord(data) ? validNickname(data.nickname) : undefined;
                    if (!nickname) return sendError(conn, ErrorCode.NICKNAME_INVALID);
                    return handleServiceResult(conn, service.createRoom(conn, { nickname }));
                }
                case "joinRoom": {
                    if (!isRecord(data)) return invalidPacket(conn);
                    const nickname = validNickname(data.nickname);
                    if (!nickname) return sendError(conn, ErrorCode.NICKNAME_INVALID);
                    if (typeof data.roomId !== "string" || !/^\d{4}$/.test(data.roomId)) {
                        return sendError(conn, ErrorCode.INVALID_ROOM_ID);
                    }
                    return handleServiceResult(conn, service.joinRoom(conn, { nickname, roomId: data.roomId }));
                }
                case "startGame":
                    return handleServiceResult(conn, service.startGame(conn));
                case "selectWord": {
                    if (!isRecord(data) || !isNonNegativeInteger(data.index)) return invalidPacket(conn);
                    return handleServiceResult(conn, service.selectWord(conn, { index: data.index }));
                }
                case "draw": {
                    const payload = parseDraw(data);
                    if (!payload) return invalidPacket(conn);
                    return handleServiceResult(conn, service.draw(conn, payload));
                }
                case "chat": {
                    const text = validChat(data);
                    if (!text) return invalidPacket(conn);
                    return handleServiceResult(conn, service.chat(conn, { text }));
                }
            }
        } catch (error) {
            // 服務層失敗時保留連線，其他玩家與下一個封包仍可正常處理。
            console.error(`GameService failed for ${event}:`, error);
        }
    };

    conn.onClose = () => {
        try {
            service.onDisconnect(conn);
        } catch (error) {
            console.error("GameService disconnect cleanup failed:", error);
        }
    };
}

function handleServiceResult(conn: Connection, result: ErrorCode | void): void {
    if (result !== undefined) sendError(conn, result);
}

function invalidPacket(conn: Connection): void {
    sendError(conn, ErrorCode.INVALID_PACKET);
}

function sendError(conn: Connection, code: ErrorCode): void {
    conn.send("error", { code });
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validNickname(value: unknown): string | undefined {
    if (typeof value !== "string") return undefined;
    const nickname = value.trim();
    return nickname.length >= 1 && nickname.length <= 12 ? nickname : undefined;
}

function validChat(value: unknown): string | undefined {
    if (!isRecord(value) || typeof value.text !== "string") return undefined;
    const text = value.text.trim();
    return text.length >= 1 && text.length <= 200 ? text : undefined;
}

function parseDraw(value: unknown): DrawPayload | undefined {
    if (!isRecord(value) || (value.type !== "stroke" && value.type !== "clear")) return undefined;
    if (value.type === "clear") return { type: "clear" };

    if (
        (value.tool !== "pen" && value.tool !== "eraser") ||
        typeof value.color !== "string" ||
        typeof value.size !== "number" ||
        !Number.isFinite(value.size) ||
        value.size <= 0 ||
        !Array.isArray(value.points) ||
        value.points.length > 200
    ) {
        return undefined;
    }

    const points: { x: number; y: number }[] = [];
    for (const point of value.points) {
        if (!isRecord(point) || !isCoordinate(point.x) || !isCoordinate(point.y)) return undefined;
        points.push({ x: point.x, y: point.y });
    }
    return { type: "stroke", tool: value.tool, color: value.color, size: value.size, points };
}

function isCoordinate(value: unknown): value is number {
    return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
}

function isNonNegativeInteger(value: unknown): value is number {
    return typeof value === "number" && Number.isInteger(value) && value >= 0;
}
