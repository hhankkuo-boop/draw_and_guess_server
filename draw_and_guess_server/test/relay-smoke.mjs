/** Run after npm run build. Argument: path to the teammate's socket_server/main.py. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";
import WebSocket from "ws";

if (!process.argv[2]) throw Error("Usage: node test/relay-smoke.mjs <socket_server/main.py>");
const relayFile = resolve(process.argv[2]);
const children = [];
const clients = [];
// Exercise the teammate's actual relay code, binding only this test to an ephemeral loopback port.
const bootstrap = [
    "import runpy, socket, sys",
    "class LocalSocket(socket.socket):",
    "    def bind(self, address):",
    "        super().bind(('127.0.0.1', 0))",
    "        print('TEST_PORT', self.getsockname()[1], flush=True)",
    "socket.socket = LocalSocket",
    "runpy.run_path(sys.argv[1],run_name='__main__')",
].join("\n");
let abort;
const failure = new Promise((_,reject) => { abort = reject; });
function child(command, args, options) {
    const p = spawn(command,args,{...options,windowsHide:true,stdio:["ignore","pipe","pipe"]});
    children.push(p);
    p.on("error",abort);
    p.on("exit",code=>abort(Error(command+" ended: "+code)));
    p.stderr.on("data",chunk=>process.stderr.write(chunk));
    return p;
}
async function smoke() {
    const relay=child(process.env.PYTHON || "python",["-B","-u","-c",bootstrap,relayFile],{cwd:dirname(relayFile)});
    const lines=createInterface({input:relay.stdout});
    const port=await new Promise(resolvePort=>{
        lines.on("line",line=>{if(line.startsWith("TEST_PORT ")) resolvePort(Number(line.split(" ")[1]));});
    });
    const registered = new Promise(ok=>lines.on("line",line=>{if(line.startsWith("Game server registered:")) ok();}));
    const url="ws://127.0.0.1:"+port;
    const backend=child(process.execPath,[fileURLToPath(new URL("../dist/index.js",import.meta.url))],
        {env:{...process.env,WS_SERVER_URL:url}});
    backend.stdout.resume();
    await registered;
    async function connect() {
        const ws=new WebSocket(url);
        clients.push(ws);
        const inbox=[], waiters=[];
        ws.on("message",raw=>{
            const msg=JSON.parse(raw.toString());
            const i=waiters.findIndex(w=>w.match(msg));
            if(i<0) inbox.push(msg);
            else waiters.splice(i,1)[0].resolve(msg.data);
        });
        await once(ws,"open");
        return {send:(event,data)=>ws.send(JSON.stringify({event,data})), next:(event,pred=()=>true)=>{
            const match=msg=>msg.event===event && pred(msg.data);
            const i=inbox.findIndex(match);
            if(i>=0) return Promise.resolve(inbox.splice(i,1)[0].data);
            return new Promise(resolve=>waiters.push({match,resolve}));
        }};
    }
    const host=await connect(), guest=await connect();
    host.send("createRoom",{nickname:"A"});
    const joined=await host.next("roomJoined");
    guest.send("joinRoom",{nickname:"B",roomId:joined.roomId});
    assert.equal((await guest.next("roomJoined")).players.length,2);
    host.send("startGame");
    const selecting=await host.next("stateChanged",s=>s.state==="selecting");
    const [drawer,guesser]=selecting.isDrawer?[host,guest]:[guest,host];
    const secret=selecting.isDrawer?selecting:await guest.next("stateChanged",s=>s.state==="selecting");
    drawer.send("selectWord",{index:1});
    await guesser.next("stateChanged",s=>s.state==="drawing");
    for(const action of [
        ...["pen","eraser"].map(tool=>({type:"stroke",tool,color:"#ffcd57",size:5,points:[{x:0,y:1}]})),
        {type:"fill",color:"#2d2a5e",point:{x:0.4,y:0.6}},{type:"clear"}]) {
        drawer.send("draw",action);
        assert.deepEqual(await guesser.next("draw"),action);
    }
    guesser.send("chat",{text:secret.wordChoices[0].word});
    await drawer.next("stateChanged",s=>s.state==="settling");
    host.send("disconnect");
    await guest.next("stateChanged",s=>s.state==="awarding");
    console.log("PASS: teammate relay + game server + 2 WebSocket clients; rooms, phases, four draw actions, guess, explicit leave");
}
const timeout=setTimeout(()=>abort(Error("Relay smoke test timed out")),15000);
try {
    await Promise.race([smoke(),failure]);
} finally {
    clearTimeout(timeout);
    for(const ws of clients) ws.terminate();
    for(const p of children.reverse()) if(p.exitCode===null) p.kill();
}
