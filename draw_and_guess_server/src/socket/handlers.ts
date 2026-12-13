import { RoomManager } from "../services/RoomManager.js";
import { RoomSession, phaseSeconds } from "../services/RoomSession.js";
import { Player } from "../models/Player.js";
import { ErrorCode as Err, NAME_MAX_LENGTH, type Send } from "../protocol/types.js";
import { parseDraw, record } from "../protocol/draw.js";

export class GameHandlers {
    private players = new Map<string, Player>();
    private sessions = new Map<string, RoomSession>();
    constructor(private send: Send, private seconds = phaseSeconds) { }

    receive(id: string, event: string, data: unknown) {
        console.log(`Received event:"${event}", data:${JSON.stringify(data)} from:${id}`)
        const error = (code: Err) => this.send(id, "error", { code });
        if (event === "createRoom" || event === "joinRoom") {
            if (this.players.has(id)) return error(Err.invalidAction);
            if (!record(data) || typeof data.nickname !== "string" || !data.nickname.trim() ||
                data.nickname.trim().length > NAME_MAX_LENGTH) return error(Err.invalidName);
            const player = new Player(id, data.nickname.trim());
            if (event === "joinRoom" && typeof data.roomId !== "string") return error(Err.invalidRoomId);
            const result = event === "createRoom" ? RoomManager.createRoom(player) : RoomManager.joinRoom(data.roomId as string, player);
            if (!result.ok) return error(result.error);
            const room = result.room;
            const session = this.sessions.get(room.id) ?? new RoomSession(room, this.send, this.seconds);
            this.sessions.set(room.id, session);
            this.players.set(id, player);
            this.send(id, "roomJoined", { roomId: room.id, isHost: room.isHost(id), players: session.players(id) });
            if (event === "createRoom") session.publishState();
            else {
                session.updatePlayers();
                session.announce("room", viewer => player.nickname + (viewer === id ? "(You)" : "") + " joined the room.");
            }
            return;
        }
        const player = this.players.get(id);
        if (!player) return error(Err.invalidAction);
        const session = this.sessions.get(player.roomId)!;
        switch (event) {
            case "startGame":
                if (data != null) return error(Err.invalidPacket);
                if (!session.room.isHost(id)) return error(Err.notHost);
                if (session.room.game.isPlaying()) return error(Err.gameStarted);
                if (!session.start()) return error(Err.tooFew);
                return;
            case "selectWord":
                if (!record(data) || typeof data.index !== "number" || !Number.isSafeInteger(data.index) || data.index < 1) return error(Err.invalidPacket);
                if (!session.select(id, data.index)) return error(Err.invalidAction);
                return;
            case "draw": {
                const draw = parseDraw(data);
                if (!draw) return error(Err.invalidPacket);
                if (!session.draw(player, draw)) return error(Err.invalidAction);
                return;
            }
            case "chat":
                if (!record(data) || typeof data.text !== "string" || !data.text.trim()) return error(Err.invalidPacket);
                session.chat(player, data.text.trim());
                return;
            default: return error(Err.invalidPacket);
        }
    }
    close() {
        for (const session of this.sessions.values()) {
            session.stop();
            RoomManager.rooms.delete(session.room.id);
        }
        this.sessions.clear();
        this.players.clear();
    }
    disconnect(id: string) {
        console.log(`${id} disconneted`)
        const player = this.players.get(id);
        if (!player) return;
        const session = this.sessions.get(player.roomId)!;
        const wasHost = session.room.isHost(id);
        this.players.delete(id);
        RoomManager.leave(player);
        if (session.room.isEmpty()) {
            session.stop();
            this.sessions.delete(session.room.id);
        } else session.afterLeave(player, wasHost);
    }
}
