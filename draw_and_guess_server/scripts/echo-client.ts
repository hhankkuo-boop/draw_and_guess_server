const endpoint = process.env.WS_URL ?? "ws://localhost:3000";
const socket = new WebSocket(endpoint);

socket.addEventListener("open", () => {
    console.log(`connected to ${endpoint}`);
    socket.send(JSON.stringify({ event: "chat", data: { text: "hi" } }));
});

socket.addEventListener("message", (event) => {
    console.log("received:", event.data);
    socket.close();
});

socket.addEventListener("error", () => {
    console.error("WebSocket connection failed");
    process.exitCode = 1;
});
