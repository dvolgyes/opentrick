import { describe, expect, it } from "vitest";
import {
	applyAction,
	type Board,
	boardStatus,
	createBoard,
	legalActions,
	scoreBoard,
	scoreBoardAtDeclarerTricks,
} from "../../src/bridge/engine";
import type { BridgeState } from "../../src/game/bridge";
import type { Entry } from "../../src/p2p/wire";
import type { JsonObject, Seat } from "../../src/protocol";
import { boardHistory } from "../../src/ui/board-history";
import { bidding, DEAL } from "./bridge-fixtures";
import { AUTH_1, commandId } from "./p2p-fixtures";
import { afterTricks, CONFIG, tableState } from "./table-model-fixtures";

const NAMES = { N: "Anna", E: "Bea", S: "Cid", W: "Dan" };
const NONE = new Set<Seat>();

function log(...events: JsonObject[]): Entry[] {
	return events.map((event, index) => ({
		seq: index + 1,
		auth: AUTH_1,
		prevAuth: index === 0 ? null : AUTH_1,
		id: commandId(index + 1),
		seat: "N",
		gen: 1,
		kind: "cmd",
		payload: {},
		event,
	}));
}

function finishedDeal(board: Board, finished: Board, bots: Seat[] = []) {
	return {
		kind: "deal",
		board: board as unknown as JsonObject,
		finished: { board: finished, names: NAMES, bots } as unknown as JsonObject,
	};
}

function stateOf(board: Board, results: BridgeState["results"]): BridgeState {
	return { ...tableState(board), results };
}

const ONE = afterTricks(bidding(createBoard(1, DEAL), "1S P P P"), 13);
const TWO = afterTricks(bidding(createBoard(2, DEAL), "P P P 1C P P P"), 13);
const THREE = createBoard(3, DEAL);

function resultOf(board: Board) {
	const result = scoreBoard(board);
	if (!result) throw new Error("the board is not over");
	return result;
}

describe("board history", () => {
	it("lists the boards that the deals recorded, newest first, with who sat where", () => {
		const entries = log(
			{ kind: "deal", board: ONE as unknown as JsonObject },
			finishedDeal(TWO, ONE, ["E"]),
			finishedDeal(THREE, TWO),
		);
		const history = boardHistory(
			entries,
			stateOf(THREE, [resultOf(ONE), resultOf(TWO)]),
			CONFIG,
			NONE,
		);
		expect(history.map((row) => row.number)).toEqual([2, 1]);
		const [second, first] = history;
		expect(second?.dealer).toBe("E");
		expect(second?.calls).toEqual(["P", "P", "P", "1C", "P", "P", "P"]);
		expect(first?.result).toEqual(resultOf(ONE));
		expect(first?.claimed).toBe(false);
		expect(first?.players).toEqual([
			{ seat: "N", name: "Anna", bot: false },
			{ seat: "E", name: "Bea", bot: true },
			{ seat: "S", name: "Cid", bot: false },
			{ seat: "W", name: "Dan", bot: false },
		]);
		expect(first?.hands.find((hand) => hand.seat === "W")?.suits).toEqual([
			{ suit: "S", cards: [] },
			{ suit: "H", cards: ["H3", "H2"] },
			{ suit: "D", cards: ["D5", "D4", "D3", "D2"] },
			{ suit: "C", cards: ["C8", "C7", "C6", "C5", "C4", "C3", "C2"] },
		]);
		const status = boardStatus(ONE);
		expect(first?.tricks).toHaveLength(13);
		const [trick] = status.tricks;
		expect(first?.tricks[0]).toEqual({
			cards: trick?.cards.map((card, index) => ({
				seat: (["E", "S", "W", "N"] as const)[index],
				card,
			})),
			winner: trick?.winner,
		});
	});

	it("adds the current board once it is over, with the names and robots it has now", () => {
		const playingOne = afterTricks(
			bidding(createBoard(1, DEAL), "1S P P P"),
			3,
		);
		expect(boardHistory([], stateOf(playingOne, []), CONFIG, NONE)).toEqual([]);
		const [row] = boardHistory(
			[],
			stateOf(ONE, [resultOf(ONE)]),
			CONFIG,
			new Set<Seat>(["W"]),
		);
		expect(row?.players.map((player) => [player.name, player.bot])).toEqual([
			[CONFIG.names.N, false],
			[CONFIG.names.E, false],
			[CONFIG.names.S, false],
			[CONFIG.names.W, true],
		]);
	});

	it("marks a claimed board and keeps the trick that the claim cut short", () => {
		const two = afterTricks(bidding(createBoard(1, DEAL), "1S P P P"), 2);
		const actor = boardStatus(two).actor;
		const [lead] = actor === undefined ? [] : legalActions(two, actor);
		const led = actor && lead ? applyAction(two, actor, lead) : undefined;
		if (!led?.ok) throw new Error("no lead to the third trick");
		const cut = led.board;
		const { contract } = boardStatus(cut);
		if (!contract) throw new Error("the board has no contract");
		const result = scoreBoardAtDeclarerTricks(cut, contract, 12);
		const state: BridgeState = {
			...stateOf(cut, [result]),
			claimResult: {
				id: commandId(9),
				board: 1,
				requester: "N",
				tricks: 10,
				result,
			},
		};
		const [row] = boardHistory([], state, CONFIG, NONE);
		expect(row?.claimed).toBe(true);
		expect(row?.result).toEqual(result);
		expect(row?.tricks).toHaveLength(3);
		expect(row?.tricks[2]?.winner).toBeUndefined();
	});

	it("starts again after a reset, and skips a recorded board that is not valid", () => {
		const entries = log(
			finishedDeal(TWO, ONE),
			{ kind: "reset-applied", requester: "N", board: null },
			{ kind: "deal", board: ONE as unknown as JsonObject },
			{
				kind: "deal",
				board: TWO as unknown as JsonObject,
				finished: { board: { ...ONE, cards: ["SA"] }, names: NAMES, bots: [] },
			},
		);
		expect(
			boardHistory(entries, stateOf(createBoard(2, DEAL), []), CONFIG, NONE),
		).toEqual([]);
	});
});
