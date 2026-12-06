import { type Card, SUITS, type Suit, suitOf } from "../bridge/cards";
import { type BoardResult, boardStatus, scoreBoard } from "../bridge/engine";
import type { Call } from "../bridge/rules";
import {
	type BridgeState,
	type FinishedBoard,
	parseFinishedBoard,
} from "../game/bridge";
import type { Entry } from "../p2p/wire";
import {
	isObject,
	type RoomConfig,
	SEATS,
	type Seat,
	seatAfter,
} from "../protocol";

export interface HistoryPlayer {
	readonly seat: Seat;
	readonly name: string;
	readonly bot: boolean;
}

export interface HistoryHand {
	readonly seat: Seat;
	/** The cards of each suit, spades first, highest first. */
	readonly suits: readonly {
		readonly suit: Suit;
		readonly cards: readonly Card[];
	}[];
}

export interface HistoryTrick {
	/** The cards in the order they were played, from the leader. */
	readonly cards: readonly { readonly seat: Seat; readonly card: Card }[];
	/** Undefined for a trick that a claim ended. */
	readonly winner: Seat | undefined;
}

/** One finished board of this game, for the History dialog. */
export interface HistoryBoard {
	readonly number: number;
	/** Undefined only when the table has no result for a board that a claim ended. */
	readonly result: BoardResult | undefined;
	/** The declarer claimed the tricks that were not played. */
	readonly claimed: boolean;
	readonly dealer: Seat;
	/** The auction in the order the calls were made, from the dealer. */
	readonly calls: readonly Call[];
	readonly players: readonly HistoryPlayer[];
	readonly hands: readonly HistoryHand[];
	readonly tricks: readonly HistoryTrick[];
}

/**
 * The finished boards of the current game, newest first. Each deal event records the board that it replaces; the
 * current board joins once it is over, with the names and robot seats it has now. A reset starts a new game.
 */
export function boardHistory(
	entries: readonly Entry[],
	state: BridgeState,
	config: RoomConfig,
	bots: ReadonlySet<Seat>,
): HistoryBoard[] {
	const boards = new Map<number, FinishedBoard>();
	for (const entry of entries) {
		if (entry.kind !== "cmd" || !isObject(entry.event)) continue;
		const { kind, finished } = entry.event;
		if (kind === "reset-applied") boards.clear();
		if (kind !== "deal" || finished === undefined) continue;
		const parsed = parseFinishedBoard(finished, state.startingDealer);
		if (parsed) boards.set(parsed.board.number, parsed);
	}
	const { board } = state;
	if (
		board &&
		(boardStatus(board).phase === "complete" ||
			state.claimResult?.board === board.number)
	)
		boards.set(board.number, {
			board,
			names: config.names,
			bots: SEATS.filter((seat) => bots.has(seat)),
		});
	return [...boards.values()]
		.sort((a, b) => b.board.number - a.board.number)
		.map((item) =>
			historyBoard(
				item,
				state.results.find((result) => result.number === item.board.number),
			),
		);
}

function played(leader: Seat, cards: readonly Card[]): HistoryTrick["cards"] {
	return cards.map((card, index) => ({ seat: seatAfter(leader, index), card }));
}

function historyBoard(
	{ board, names, bots }: FinishedBoard,
	recorded: BoardResult | undefined,
): HistoryBoard {
	const status = boardStatus(board);
	const tricks: HistoryTrick[] = status.tricks.map((trick) => ({
		cards: played(trick.leader, trick.cards),
		winner: trick.winner,
	}));
	if (status.current && status.current.cards.length > 0)
		tricks.push({
			cards: played(status.current.leader, status.current.cards),
			winner: undefined,
		});
	return {
		number: board.number,
		result: recorded ?? scoreBoard(board),
		claimed: status.phase !== "complete",
		dealer: board.dealer,
		calls: board.calls,
		players: SEATS.map((seat) => ({
			seat,
			name: names[seat],
			bot: bots.includes(seat),
		})),
		hands: SEATS.map((seat) => ({
			seat,
			suits: SUITS.map((suit) => ({
				suit,
				cards: board.deal[seat].filter((card) => suitOf(card) === suit),
			})),
		})),
		tricks,
	};
}
