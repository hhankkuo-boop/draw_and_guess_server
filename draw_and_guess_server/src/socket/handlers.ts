/**
 * Socket 事件收發。負責人:彭于誠(呼叫 services,邏輯由徐育聖實作)
 */
import { ClientEvent } from "../protocol/events.js";
import { NetManager } from "./NetManager.js";

export function registerHandlers(): void {
    NetManager.on("Hello!", (sender, data) => {
        NetManager.send("Hello, Too!", data, [sender])
    });
    NetManager.on(ClientEvent.CreateRoom, (sender, data) => { });
    // TODO @彭于誠: 依下列事件呼叫 services
    NetManager.on(ClientEvent.CreateRoom, (sender, data) => { }); // CreateRoomReq → RoomJoinedRes 或 ErrorRes
    NetManager.on(ClientEvent.JoinRoom, (sender, data) => { });   // JoinRoomReq → RoomJoinedRes 或 ErrorRes
    NetManager.on(ClientEvent.StartGame, (sender, data) => { });
    NetManager.on(ClientEvent.SelectWord, (sender, data) => { });
    NetManager.on(ClientEvent.Draw, (sender, data) => { });
    NetManager.on(ClientEvent.Chat, (sender, data) => { });
    NetManager.on("disconnect", (sender, data) => { });
}
