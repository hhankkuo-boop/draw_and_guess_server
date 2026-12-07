/** WebSocket 封包事件名稱，集中於此可避免前後端拼字不一致。 */
export const ClientEvent = {
    CreateRoom: "createRoom",
    JoinRoom: "joinRoom",       // 首頁「Join Room」:帶 nickname + roomId
    StartGame: "startGame",
    SelectWord: "selectWord",
    Draw: "draw",
    Chat: "chat",
} as const;

export const ServerEvent = {
    RoomJoined: "roomJoined",
    Error: "error",
    StateChanged: "stateChanged",
    UpdatePlayers: "updatePlayers",
    UpdateHint: "updateHint",
    Draw: "draw",
    Chat: "chat",
} as const;
