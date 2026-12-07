import type { Connection } from "../net/Connection.js";
import type {
    ChatPayload,
    CreateRoomPayload,
    DrawPayload,
    JoinRoomPayload,
    SelectWordPayload,
} from "../protocol/types.js";
import type { GameService } from "./handlers.js";

/**
 * 通訊層開發與手動驗收用的服務。正式遊戲服務完成後可直接以相同介面替換，
 * 不需要修改 Connection 或 handlers。
 */
export const mockService: GameService = {
    createRoom(conn: Connection, data: CreateRoomPayload): void {
        conn.attachment = { nickname: data.nickname };
        conn.send("roomJoined", {
            roomId: "0001",
            isHost: true,
            players: [mockPlayer(data.nickname, true)],
        });
    },
    joinRoom(conn: Connection, data: JoinRoomPayload): void {
        conn.attachment = { nickname: data.nickname };
        conn.send("roomJoined", {
            roomId: data.roomId,
            isHost: false,
            players: [mockPlayer(data.nickname, false)],
        });
    },
    startGame(_conn: Connection): void {
        console.log("mock startGame");
    },
    selectWord(_conn: Connection, data: SelectWordPayload): void {
        console.log("mock selectWord", data.index);
    },
    draw(_conn: Connection, _data: DrawPayload): void {
        console.log("mock draw");
    },
    chat(conn: Connection, data: ChatPayload): void {
        const attachment = conn.attachment as { nickname?: string } | undefined;
        conn.send("chat", { kind: "player", from: attachment?.nickname ?? "player", text: data.text });
    },
    onDisconnect(_conn: Connection): void {
        console.log("mock disconnected");
    },
};

function mockPlayer(nickname: string, isHost: boolean) {
    return { nickname: `${nickname}你`, isHost, isDrawer: false, hasGuessed: false, score: 0, rank: 1 };
}
