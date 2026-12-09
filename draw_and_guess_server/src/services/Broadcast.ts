/**
 * 轉發畫面/聊天訊息給整個房間。負責人:徐育聖
 */
import type { Room } from "../models/Room.js";
import { NetManager } from "../socket/NetManager.js";

export class Broadcast {
    // TODO @徐育聖:
    // - toRoom(room: Room, event: string, data: unknown):
    //     取得房間內所有玩家 id,呼叫 NetManager.send(event, data, targets)
    static toRoom(room: Room, event: string, data: unknown): Promise<void> {
        const targets = [...room.players.keys()];
        return NetManager.send(event, data, targets);
    }

    // - toRoomExcept(room: Room, exceptId: string, event: string, data: unknown):
    //     過濾掉 exceptId 後,呼叫 NetManager.send(event, data, targets)
    static toRoomExcept(
        room: Room,
        exceptId: string,
        event: string,
        data: unknown,
    ): Promise<void> {
        const targets = [...room.players.keys()].filter(
            (playerId) => playerId !== exceptId,
        );
        return NetManager.send(event, data, targets);
    }
}
