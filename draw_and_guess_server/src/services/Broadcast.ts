/**
 * 轉發畫面/聊天訊息給整個房間。實際廣播會由服務層持有的 Connection 集合完成，
 * 因此通訊層不再依賴 Socket.IO 的房間 API。
 */
export class Broadcast {}
