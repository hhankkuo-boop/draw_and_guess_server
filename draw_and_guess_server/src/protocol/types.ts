/**
 * 前後端 WebSocket 封包的唯一契約。通訊層只驗證這裡的資料形狀，
 * 遊戲規則（房主、回合、計分）仍由 GameService 決定。
 */
export const ROOM_ID_PATTERN = /^\d{4}$/;
export const NAME_MAX_LENGTH = 12;

export enum GameState {
    waiting = "waiting",
    selecting = "selecting",
    drawing = "drawing",
    settling = "settling",
    awarding = "awarding",

    // 讓尚未遷移的模型可繼續編譯；對外封包一律使用上述正式名稱。
    waitingRoom = "waiting",
    revealing = "settling",
}

export enum ErrorCode {
    INVALID_PACKET = "INVALID_PACKET",
    INVALID_ROOM_ID = "INVALID_ROOM_ID",
    ROOM_NOT_FOUND = "ROOM_NOT_FOUND",
    ROOM_FULL = "ROOM_FULL",
    GAME_STARTED = "GAME_STARTED",
    NICKNAME_INVALID = "NICKNAME_INVALID",
    NOT_HOST = "NOT_HOST",
    NOT_ENOUGH_PLAYERS = "NOT_ENOUGH_PLAYERS",
    NICKNAME_TAKEN = "NICKNAME_TAKEN",
    ROOMS_EXHAUSTED = "ROOMS_EXHAUSTED",

    // 舊服務層使用的成員名稱，值仍是正式 API code。
    invalidName = "NICKNAME_INVALID",
    invalidRoomId = "INVALID_ROOM_ID",
    roomNotFound = "ROOM_NOT_FOUND",
    roomFull = "ROOM_FULL",
    gameStarted = "GAME_STARTED",
    nameTaken = "NICKNAME_TAKEN",
    roomsExhausted = "ROOMS_EXHAUSTED",
}

export type Point = { x: number; y: number };
export type DrawPayload =
    | { type: "clear" }
    | { type: "stroke"; tool: "pen" | "eraser"; color: string; size: number; points: Point[] };

export type CreateRoomPayload = { nickname: string };
export type JoinRoomPayload = { nickname: string; roomId: string };
export type SelectWordPayload = { index: number };
export type ChatPayload = { text: string };

export type ClientEventMap = {
    createRoom: CreateRoomPayload;
    joinRoom: JoinRoomPayload;
    startGame: undefined;
    selectWord: SelectWordPayload;
    draw: DrawPayload;
    chat: ChatPayload;
};
export type ClientEventName = keyof ClientEventMap;

export type PlayerPayload = {
    nickname: string;
    isHost: boolean;
    isDrawer: boolean;
    hasGuessed: boolean;
    score: number;
    rank: number;
};
export type TimerInfo = { remainingSec: number };
export type WordChoice = { index: number; word: string };
export type StateChangedPayload = {
    state: GameState;
    timer: TimerInfo;
    round: number;
    hint: string;
    players: PlayerPayload[];
    isDrawer?: boolean;
    wordChoices?: WordChoice[];
    drawerNickname?: string;
    canvas?: "open" | "close";
    scores?: { nickname: string; delta: number }[];
    ranking?: { rank: number; nickname: string; score: number }[];
};
export type ChatBroadcastPayload = {
    kind: "room" | "game" | "player";
    text: string;
    from?: string;
};

export type ServerEventMap = {
    roomJoined: { roomId: string; isHost: boolean; players: PlayerPayload[] };
    error: { code: ErrorCode; message?: string };
    stateChanged: StateChangedPayload;
    updatePlayers: { players: PlayerPayload[] };
    updateHint: { hint: string };
    draw: DrawPayload;
    chat: ChatBroadcastPayload;
};
export type ServerEventName = keyof ServerEventMap;

export function isClientEventName(value: unknown): value is ClientEventName {
    return typeof value === "string" && value in CLIENT_EVENT_NAMES;
}

const CLIENT_EVENT_NAMES: Record<ClientEventName, true> = {
    createRoom: true,
    joinRoom: true,
    startGame: true,
    selectWord: true,
    draw: true,
    chat: true,
};

// 與既有模型共存的暫時型別；新通訊程式請使用上方 payload 型別。
export type CreateRoomReq = CreateRoomPayload;
export type JoinRoomReq = JoinRoomPayload;
export type RoomJoinedRes = { roomId: string; isHost: boolean };
export type ErrorRes = { code: ErrorCode; message: string };
export type PlayerInfo = { id: string; nickname: string; score: number; isDrawer: boolean };
export type ChatMessage = { sender: string; content: string; isAnswer: boolean };
export type StateChangedRes = { state: GameState; countDown: number; drawerId?: string };
export type WordChoicesRes = { words: string[] };
export type SelectWordReq = { word: string };
export type HintRes = { hint: string };
export type DrawData = DrawPayload;
export type ScoreItem = { id: string; nickname: string; score: number; delta: number };
export type RoundEndRes = { answer: string; scores: ScoreItem[] };
