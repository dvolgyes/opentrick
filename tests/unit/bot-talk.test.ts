import { describe, expect, it, vi } from "vitest";
import { LINES } from "../../src/bot/remarks";
import { BotTalk, PAUSE_MS, SLOW_MS } from "../../src/bot/talk";
import { randomBelowFrom } from "../../src/bridge/deal";
import {
	type Action,
	boardStatus,
	createBoard,
	legalActions,
} from "../../src/bridge/engine";
import {
	actionPayload,
	createBridgeModule,
	parseBridgeState,
} from "../../src/game/bridge";
import { chatPayload } from "../../src/game/chat";
import type { TableController } from "../../src/p2p/table";
import type { Entry } from "../../src/p2p/wire";
import {
	APPLICATION_FEATURES,
	type JsonObject,
	SEATS,
	type Seat,
} from "../../src/protocol";
import { call, DEAL } from "./bridge-fixtures";
import { CONFIG, ROOM_ID } from "./fixtures";

const MODULE = createBridgeModule(randomBelowFrom(() => 0));

function context(seat: Seat, seq: number) {
	return {
		roomId: ROOM_ID,
		config: CONFIG,
		seat,
		holder: `holder-${seat}`,
		commandId: `00000000-0000-4000-8000-${String(seq).padStart(12, "0")}`,
		seq,
		present: SEATS,
		features: new Map(
			SEATS.map((each) => [each, Object.values(APPLICATION_FEATURES)]),
		),
	};
}

/** The seat that must act sends `action`, or its first legal card. */
function act(state: JsonObject, seq: number, action?: Action): JsonObject {
	const board = parseBridgeState(state, ROOM_ID)?.board;
	const seat = board ? boardStatus(board).actor : undefined;
	const chosen =
		action ?? (board && seat ? legalActions(board, seat)[0] : undefined);
	if (!board || !seat || !chosen) throw new Error("nobody can act");
	const result = MODULE.apply(
		state,
		context(seat, seq),
		actionPayload(ROOM_ID, board, chosen),
	);
	if (!result.ok) throw new Error(result.reason);
	return result.state;
}

/** Board 1 dealt by North; North opens 1♣ and plays it after `cards` cards. */
function played(cards: number): JsonObject {
	let state: JsonObject = {
		...MODULE.initialState(ROOM_ID, CONFIG),
		board: createBoard(1, DEAL),
	};
	let seq = 1;
	for (const text of ["1C", "P", "P", "P"])
		state = act(state, seq++, call(text));
	for (let card = 0; card < cards; card++) state = act(state, seq++);
	return state;
}

function fresh(): JsonObject {
	return {
		...MODULE.initialState(ROOM_ID, CONFIG),
		board: createBoard(1, DEAL),
	};
}

class Clock {
	now = 0;
	#next = 1;
	readonly #timers = new Map<number, { at: number; run: () => void }>();

	setTimeout = (run: () => void, ms: number): number => {
		const id = this.#next++;
		this.#timers.set(id, { at: this.now + ms, run });
		return id;
	};

	clearTimeout = (id: number | undefined): void => {
		if (id !== undefined) this.#timers.delete(id);
	};

	advance(ms: number): void {
		this.now += ms;
		for (const [id, timer] of [...this.#timers])
			if (timer.at <= this.now) {
				this.#timers.delete(id);
				timer.run();
			}
	}
}

/** A host page at North, alone with bots at East, South and West. */
function table(state: JsonObject, options: { entries?: Entry[] } = {}) {
	const listeners = new Set<() => void>();
	const sendBot = vi.fn(async (_seat: Seat, _payload: JsonObject) => ({
		ok: true as const,
	}));
	const page = { state, hosting: true };
	const controller = {
		tableId: ROOM_ID,
		view: () => ({
			hosting: page.hosting,
			ready: true,
			seat: "N",
			table: { config: CONFIG, state: page.state },
			roster: { bots: ["E", "S", "W"], autoplaySeats: [], peers: [] },
		}),
		onChange: (listener: () => void) => {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		entries: () => options.entries ?? [],
		sendBot,
	} as unknown as TableController;
	const clock = new Clock();
	const talk = new BotTalk(controller, clock, () => 0);
	const change = (next: JsonObject): void => {
		page.state = next;
		for (const listener of listeners) listener();
	};
	return { talk, clock, sendBot, change, page };
}

function said(sendBot: ReturnType<typeof table>["sendBot"]) {
	return sendBot.mock.calls.map(([seat, payload]) => [seat, payload.text]);
}

describe("BotTalk", () => {
	it("makes one remark after a board ends, after a pause, from a bot seat", () => {
		const { talk, clock, sendBot, change } = table(played(51));
		talk.start();
		change(played(52));
		expect(sendBot).not.toHaveBeenCalled();
		clock.advance(PAUSE_MS);
		const [[seat, text]] = said(sendBot) as [[Seat, string]];
		expect(seat).toBe("S");
		expect([LINES.wdp[0], LINES.vwdp[0], LINES.blp[0]]).toContain(text);
		expect(sendBot.mock.calls[0]?.[1]).toEqual(chatPayload(ROOM_ID, text));
		change(played(52));
		clock.advance(PAUSE_MS);
		expect(sendBot).toHaveBeenCalledTimes(1);
	});

	it("says nothing about a board that ended before it started", () => {
		const { talk, clock, sendBot, change } = table(played(52));
		talk.start();
		change(played(52));
		clock.advance(SLOW_MS);
		expect(sendBot).not.toHaveBeenCalled();
	});

	it("drops a pending remark when it stops", () => {
		const { talk, clock, sendBot, change } = table(played(51));
		talk.start();
		change(played(52));
		talk.stop();
		clock.advance(PAUSE_MS);
		expect(sendBot).not.toHaveBeenCalled();
	});

	it("greets once before the first call of the game", () => {
		const { talk, clock, sendBot, change } = table(fresh());
		talk.start();
		change(fresh());
		clock.advance(PAUSE_MS);
		expect(said(sendBot)).toEqual([["E", LINES.greeting[0]]]);
	});

	it("does not greet again when the log already holds a bot remark", () => {
		const remark = {
			seq: 1,
			kind: "cmd",
			event: { type: "event", fromName: "Robot", text: "GLHF", bot: true },
		} as unknown as Entry;
		const { talk, clock, sendBot } = table(fresh(), { entries: [remark] });
		talk.start();
		clock.advance(PAUSE_MS);
		expect(sendBot).not.toHaveBeenCalled();
	});

	it("yawns once when the player takes more than 20 seconds to play, from a bot opponent", () => {
		const { talk, clock, sendBot, change } = table(played(1));
		talk.start();
		clock.advance(SLOW_MS - 1);
		expect(sendBot).not.toHaveBeenCalled();
		clock.advance(1);
		expect(said(sendBot)).toEqual([["E", LINES.sleepy[0]]]);
		change(played(1));
		clock.advance(3 * SLOW_MS);
		expect(sendBot).toHaveBeenCalledTimes(1);
	});

	it("stops the slow clock when the card is played and never times a bot", () => {
		const { talk, clock, sendBot, change } = table(played(1));
		talk.start();
		clock.advance(SLOW_MS / 2);
		change(played(2));
		clock.advance(3 * SLOW_MS);
		expect(sendBot).not.toHaveBeenCalled();
	});

	it("is silent in a page that is not the host", () => {
		const { talk, clock, sendBot, change, page } = table(played(51));
		page.hosting = false;
		talk.start();
		change(played(52));
		clock.advance(3 * SLOW_MS);
		expect(sendBot).not.toHaveBeenCalled();
	});
});
