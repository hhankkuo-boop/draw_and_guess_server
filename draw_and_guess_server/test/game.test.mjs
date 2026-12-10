import test from "node:test";
import assert from "node:assert/strict";
import { GameHandlers } from "../dist/socket/handlers.js";
import { WordService } from "../dist/services/WordService.js";

test("word bank provides unique, lowercase English drawing prompts", () => {
    const words = WordService.all;
    assert.ok(words.length >= 60); // Three choices per turn for two rounds of ten players.
    assert.equal(new Set(words).size, words.length);
    for (const word of words) assert.match(word, /^[a-z]+$/);
});

function setup(t, count = 2) {
    const sent = [];
    const game = new GameHandlers((id, event, data) => sent.push({ id, event, data }));
    t.after(() => game.close());
    const call = (id, event, data) => game.receive(id, event, data);
    const last = (id, event) => sent.findLast(m => m.id === id && m.event === event)?.data;
    call("p0", "createRoom", { nickname: "同名" });
    const { roomId } = last("p0", "roomJoined");
    const join = i => call("p" + i, "joinRoom", { roomId, nickname: "同名" });
    for (let i = 1; i < count; i++) join(i);
    return { game, sent, call, last, join, roomId };
}
test("room notices use English and preserve player nicknames", t => {
    const { game, last } = setup(t);
    assert.equal(last("p0", "chat").text, "同名 joined the room.");
    assert.equal(last("p1", "chat").text, "同名(You) joined the room.");
    game.disconnect("p0");
    assert.equal(last("p1", "chat").text, "同名 left the room. 同名(You) is now the host.");
});
test("capacity, duplicate nicknames, recipient-specific identity and errors", t => {
    const {call, last, join, roomId} = setup(t, 1);
    assert.match(roomId, /^(?!0000)\d{4}$/);
    call("p0","startGame"); assert.equal(last("p0","error").code,"NOT_ENOUGH_PLAYERS");
    call("bad","joinRoom",{nickname:"x",roomId:"0000"}); assert.equal(last("bad","error").code,"INVALID_ROOM_ID");
    for (let i=1;i<=10;i++) join(i);
    assert.equal(last("p10","error").code,"ROOM_FULL");
    const mine = last("p9","roomJoined").players;
    assert.equal(mine.length,10);
    assert.equal(mine.filter(p=>p.nickname==="同名(You)").length,1);
    assert.ok(mine.every(p=>p.rank===1 && !("id" in p)));
    call("p1","startGame"); assert.equal(last("p1","error").code,"NOT_HOST");
});
test("two rounds, private choices, answer routing, scores, deadlines and reset", t => {
    t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1000 });
    const {call,last,sent} = setup(t);
    call("p0","startGame");
    for (const round of [1,2]) {
        const drawers = new Set();
        for (let turn=0;turn<2;turn++) {
            const drawer = last("p0","stateChanged").isDrawer ? "p0" : "p1";
            const guesser = drawer === "p0" ? "p1" : "p0";
            const selecting = last(drawer,"stateChanged");
            assert.equal(selecting.hint, "Choose a word to draw.");
            assert.equal(last(guesser,"stateChanged").hint, "Waiting for the artist to choose a word.");
            assert.equal(selecting.round,round); assert.equal(selecting.state,"selecting");
            assert.equal(selecting.wordChoices.length,3);
            assert.equal(selecting.timer.remainingSec,15);
            assert.ok(!("wordChoices" in last(guesser,"stateChanged")));
            drawers.add(drawer);
            call(guesser,"selectWord",{index:1}); assert.equal(last(guesser,"error").code,"INVALID_ACTION");
            call(drawer,"selectWord",{index:0}); assert.equal(last(drawer,"error").code,"INVALID_PACKET");
            const selectedIndex = turn === 0 ? 1 : 3;
            if (turn===0) t.mock.timers.tick(15000); else call(drawer,"selectWord",{index:selectedIndex});
            assert.equal(last(drawer,"stateChanged").canvas,"open");
            assert.ok(!("canvas" in last(guesser,"stateChanged")));
            const answer=selecting.wordChoices[selectedIndex-1].word;
            assert.equal(last(guesser,"stateChanged").hint,Array(answer.length).fill("_").join(" "));
            const offset=sent.length;
            call(drawer,"chat",{text:answer}); assert.equal(sent.length,offset);
            t.mock.timers.tick(30000);
            const hint = last(guesser,"updateHint").hint.split(" ");
            assert.equal(hint.length, answer.length);
            assert.equal(hint.filter(letter => letter !== "_").length, 1);
            assert.ok(hint.every((letter, i) => letter === "_" || letter === answer[i]));
            call(guesser,"chat",{text:" " + answer.toUpperCase() + " "});
            assert.equal(last(drawer,"stateChanged").state,"settling");
            assert.equal(last(drawer,"stateChanged").canvas,"close");
            assert.ok(!sent.slice(offset).some(m=>m.data.kind==="player" && m.data.text===answer));
            assert.equal(last(drawer,"chat").text,"answer:"+answer);
            assert.ok(sent.slice(offset).some(m => m.id === guesser && m.data.text === "同名(You) guessed the word!"));
            assert.ok(last(drawer,"stateChanged").scores.some(p=>p.delta===20));
            t.mock.timers.tick(8000);
        }
        assert.equal(drawers.size,2);
    }
    assert.equal(last("p0","stateChanged").state,"awarding");
    assert.equal(last("p0","stateChanged").ranking[0].rank,1);
    t.mock.timers.tick(10000);
    const waiting=last("p0","stateChanged");
    assert.equal(waiting.state,"waiting"); assert.equal(waiting.round,1);
    assert.ok(waiting.players.every(p=>p.score===0));
});
test("canvas packets are validated, room-scoped and sent in order; guessed chat stays private", t => {
    const {call,last,sent,game} = setup(t,4);
    call("outside","createRoom",{nickname:"other"});
    call("p0","startGame");
    const members=["p0","p1","p2","p3"];
    const drawer=members.find(id=>last(id,"stateChanged").isDrawer);
    const [g1,g2,g3]=members.filter(id=>id!==drawer);
    const word=last(drawer,"stateChanged").wordChoices[0].word;
    call(drawer,"selectWord",{index:1});
    const point={x:0,y:1};
    const actions=[
        ...["pen","eraser"].map(tool=>({type:"stroke",tool,color:"#2d2a5e",size:10,points:[point]})),
        {type:"fill",color:"#ffcd57",point},{type:"clear"}
    ];
    actions.forEach(action=>call(drawer,"draw",action));
    for (const id of [g1,g2,g3]) assert.deepEqual(sent.filter(m=>m.id===id && m.event==="draw").map(m=>m.data),actions);
    for (const id of [drawer,"outside"]) assert.equal(last(id,"draw"),undefined);
    call(g1,"draw",actions[0]); assert.equal(last(g1,"error").code,"INVALID_ACTION");
    call(drawer,"draw",{...actions[2],point:{x:2,y:0}}); assert.equal(last(drawer,"error").code,"INVALID_PACKET");
    call(g1,"chat",{text:word}); call(g2,"chat",{text:word});
    const start=sent.length; call(g1,"chat",{text:"private"});
    assert.deepEqual(sent.slice(start).map(m=>m.id),[g2]);
    game.disconnect(drawer);
    assert.equal(last(g3,"stateChanged").state,"settling");
    game.disconnect(g1); game.disconnect(g2);
    assert.equal(last(g3,"stateChanged").state,"awarding");
    assert.ok(last(g3,"updatePlayers").players[0].isHost);
});
