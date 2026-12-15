import { Room } from "../models/Room.js";
import { Player } from "../models/Player.js";
import { ScoreService } from "./ScoreService.js";
import { HintService } from "./HintService.js";
import { WordService } from "./WordService.js";
import { GameState as S, type Send, type StateChangedRes, type DrawData } from "../protocol/types.js";

export const phaseSeconds = { selecting: 15, drawing: 60, settling: 8, awarding: 10 };
const displayName = (p: Player, viewer: string) => p.nickname + (p.id === viewer ? "(You)" : "");

export class RoomSession {
    private timer?: ReturnType<typeof setTimeout>;
    private hintTimer?: ReturnType<typeof setTimeout>;
    private deadline = 0;
    private drawingHint = "";
    private usedWords = new Set<string>();
    private initialScores = new Map<string, number>();

    constructor(readonly room: Room, private send: Send, private seconds = phaseSeconds) {}
    private get game() { return this.room.game; }

    players(viewer: string) {
        const ranked = this.game.ranking();
        return [...this.room.players.values()].map(p => ({
            nickname: displayName(p, viewer), score: p.score, isHost: this.room.isHost(p.id),
            isDrawer: p.isDrawer, hasGuessed: p.hasGuessed, rank: 1 + ranked.findIndex(r => r.score === p.score),
        }));
    }
    updatePlayers() {
        for (const id of this.room.players.keys()) this.send(id, "updatePlayers", { players: this.players(id) });
    }
    private state(viewer: string): StateChangedRes {
        const g = this.game;
        const common = { timer: { remainingSec: Math.max(0, Math.ceil((this.deadline - Date.now()) / 1000)) },
            round: g.round, hint: g.state, players: this.players(viewer) };
        const isDrawer = viewer === g.drawerId;
        switch (g.state) {
            case S.waitingRoom: return { ...common, state: S.waitingRoom };
            case S.selecting: return isDrawer
                ? { ...common, state: S.selecting, isDrawer: true, wordChoices: g.wordChoices.map((word, i) => ({ index: i + 1, word })) }
                : { ...common, state: S.selecting, isDrawer: false, drawerNickname: this.room.getPlayer(g.drawerId)!.nickname };
            case S.drawing: return isDrawer ? { ...common, state: S.drawing, isDrawer: true, canvas: "open", hint: g.answer }
                : { ...common, state: S.drawing, isDrawer: false, hint: this.drawingHint };
            case S.revealing: return { ...common, state: S.revealing, ...(isDrawer ? { canvas: "close" as const } : {}),
                scores: [...this.room.players.values()].map(p => ({ nickname: displayName(p, viewer),
                    delta: p.score - (this.initialScores.get(p.id) ?? p.score) })) };
            case S.awarding: return { ...common, state: S.awarding,
                ranking: common.players.map(({ nickname, score, rank }) => ({ nickname, score, rank })).sort((a,b) => a.rank-b.rank) };
        }
    }
    publishState() {
        for (const id of this.room.players.keys()) this.send(id, "stateChanged", this.state(id));
    }
    announce(kind: "room" | "game", text: (viewer: string) => string) {
        for (const id of this.room.players.keys()) this.send(id, "chat", { kind, text: text(id) });
    }
    stop() {
        clearTimeout(this.timer);
        clearTimeout(this.hintTimer);
        this.deadline = 0;
    }
    private schedule(seconds: number, next: () => void) {
        this.stop();
        this.deadline = Date.now() + seconds * 1000;
        this.timer = setTimeout(next, seconds * 1000);
        this.publishState();
    }
    start() {
        if (!this.game.start()) return false;
        this.usedWords.clear();
        this.selecting();
        return true;
    }
    private selecting() {
        this.initialScores = new Map([...this.room.players].map(([id, p]) => [id, p.score]));
        let choices = WordService.pickChoices(3, this.usedWords);
        if (choices.length === 0) {
            this.usedWords.clear();
            choices = WordService.pickChoices();
        }
        for (const word of choices) this.usedWords.add(word);
        this.game.setWordChoices(choices);
        this.schedule(this.seconds.selecting, () => this.autoSelect());
    }
    private autoSelect() {
        if (this.game.autoSelectWord()) this.startDrawing();
    }
    select(id: string, index: number) {
        if (this.game.state !== S.selecting || id !== this.game.drawerId) return false;
        if (Date.now() >= this.deadline) {
            this.autoSelect();
            return false;
        }
        const word = this.game.wordChoices[index - 1];
        if (!word || !this.game.selectWord(id, word)) return false;
        this.startDrawing();
        return true;
    }
    private startDrawing() {
        const word = this.game.answer;
        this.drawingHint = HintService.initialHint(word);
        this.schedule(this.seconds.drawing, () => this.settle());
        this.hintTimer = setTimeout(() => {
            if (Date.now() >= this.deadline || [...word].length <= 1) return;
            this.drawingHint = HintService.revealMore(word, this.drawingHint);
            for (const target of this.room.players.keys()) {
                if (target !== this.game.drawerId) this.send(target, "updateHint", { hint: this.drawingHint });
            }
        }, this.seconds.drawing * 500);
    }
    draw(player: Player, data: DrawData) {
        if (this.game.state !== S.drawing || player.id !== this.game.drawerId) return false;
        for (const target of this.room.players.keys()) if (target !== player.id) this.send(target, "draw", data);
        return true;
    }
    chat(player: Player, text: string) {
        if (this.game.state === S.drawing && Date.now() >= this.deadline) this.settle();
        const drawing = this.game.state === S.drawing;
        if (drawing && player.isDrawer) return;
        if (this.game.isCorrectGuess(player.id, text)) {
            this.game.markGuessed(player.id);
            player.addScore(ScoreService.guesserScore(this.game.elapsedMs(), this.seconds.drawing * 1000));
            this.room.getPlayer(this.game.drawerId)?.addScore(ScoreService.drawerScore(1));
            this.announce("game", viewer => displayName(player, viewer) + " guessed the word!");
            this.updatePlayers();
            if (this.game.allGuessed()) this.settle();
            return;
        }
        for (const target of this.room.players.values()) {
            if (drawing && player.hasGuessed && !target.hasGuessed) continue;
            this.send(target.id, "chat", { kind: "player", from: displayName(player, target.id), text });
        }
    }
    private settle() {
        this.game.endRound();
        this.schedule(this.seconds.settling, () => {
            if (this.game.nextRound()) this.selecting();
            else this.award();
        });
        if (this.game.answer) this.announce("game", () => "answer:" + this.game.answer);
    }
    private award() {
        this.game.end();
        this.schedule(this.seconds.awarding, () => {
            this.stop();
            this.game.reset();
            this.publishState();
            this.updatePlayers();
        });
    }
    afterLeave(player: Player, wasHost: boolean) {
        this.updatePlayers();
        const newHost = this.room.getPlayer(this.room.hostId);
        this.announce("room", viewer => player.nickname + " left the room." +
            (wasHost && newHost ? " " + displayName(newHost, viewer) + " is now the host." : ""));
        if (this.room.size === 1) {
            if (this.game.isPlaying() && this.game.state !== S.awarding) this.award();
        } else if (this.game.state === S.drawing || this.game.state === S.selecting) {
            if (this.game.state === S.selecting && player.id === this.game.drawerId) {
                this.announce("game", () => "The artist left before choosing a word. This turn was skipped.");
            }
            if (player.id === this.game.drawerId || (this.game.state === S.drawing && this.game.allGuessed())) this.settle();
        }
    }
}
