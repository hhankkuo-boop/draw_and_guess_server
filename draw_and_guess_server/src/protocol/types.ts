/** Draw and Guess API. Connection IDs are internal and never part of a player packet. */
export enum GameState {
    waitingRoom = "waiting", selecting = "selecting", drawing = "drawing",
    revealing = "settling", awarding = "awarding",
}
export const NAME_MAX_LENGTH = 12;
export const ROOM_ID_PATTERN = /^\d{4}$/;
export enum ErrorCode {
    invalidName = "NICKNAME_INVALID", invalidRoomId = "INVALID_ROOM_ID",
    roomNotFound = "ROOM_NOT_FOUND", roomFull = "ROOM_FULL", gameStarted = "GAME_STARTED",
    roomsExhausted = "ROOMS_EXHAUSTED", notHost = "NOT_HOST", tooFew = "NOT_ENOUGH_PLAYERS",
    invalidPacket = "INVALID_PACKET", invalidAction = "INVALID_ACTION",
}
export type Point = { x: number; y: number };
export type DrawData =
    | { type: "stroke"; tool: "pen" | "eraser"; color: string; size: number; points: Point[] }
    | { type: "fill"; color: string; point: Point }
    | { type: "clear" };
export type InternalPlayerInfo = { id: string; nickname: string; score: number; isDrawer: boolean };
export type PlayerInfo = { nickname: string; score: number; isDrawer: boolean; isHost: boolean; hasGuessed: boolean; rank: number };
export type CreateRoomReq = { nickname: string };
export type JoinRoomReq = CreateRoomReq & { roomId: string };
export type RoomJoinedRes = { roomId: string; isHost: boolean; players: PlayerInfo[] };
export type WordChoice = { index: number; word: string };
export type ChatMessage = { kind: "player"; from: string; text: string } | { kind: "room" | "game"; text: string };
type StateFields = { round: 1 | 2; timer: { remainingSec: number }; hint: string; players: PlayerInfo[] };
export type StateChangedRes = StateFields & (
    | { state: GameState.waitingRoom }
    | { state: GameState.selecting; isDrawer: true; wordChoices: WordChoice[] }
    | { state: GameState.selecting; isDrawer: false; drawerNickname: string }
    | { state: GameState.drawing; isDrawer: true; canvas: "open" }
    | { state: GameState.drawing; isDrawer: false }
    | { state: GameState.revealing; scores: { nickname: string; delta: number }[]; canvas?: "close" }
    | { state: GameState.awarding; ranking: { rank: number; nickname: string; score: number }[] }
);
export interface ClientToServerEvents {
    createRoom: CreateRoomReq; joinRoom: JoinRoomReq; startGame: undefined;
    selectWord: { index: number }; draw: DrawData; chat: { text: string };
}
export interface ServerToClientEvents {
    roomJoined: RoomJoinedRes; updatePlayers: { players: PlayerInfo[] }; stateChanged: StateChangedRes;
    updateHint: { hint: string }; draw: DrawData; chat: ChatMessage; error: { code: ErrorCode; message?: string };
}
export type Send = <E extends keyof ServerToClientEvents>(id: string, event: E, data: ServerToClientEvents[E]) => void;
