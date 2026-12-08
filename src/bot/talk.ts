import { boardStatus } from "../bridge/engine";
import { countHandPoints } from "../bridge/hand-points";
import {
	type BridgeState,
	isChatEvent,
	parseBridgeState,
	totals,
} from "../game/bridge";
import { chatPayload } from "../game/chat";
import type { TableController, TableView } from "../p2p/table";
import { SEATS, type Seat } from "../protocol";
import { configuredBotSeats, requestWaiting } from "./host-runner";
import {
	boardRemark,
	greeting,
	leadRemark,
	type Remark,
	sleepy,
	type Voice,
} from "./remarks";

/** A player who has not played a card for this long gets a yawn. */
export const SLOW_MS = 20_000;

/** A remark follows the event after this pause, as a person's would. */
export const PAUSE_MS = 1_200;

export interface Clock {
	setTimeout(run: () => void, ms: number): number;
	clearTimeout(id: number | undefined): void;
}

type Talker = Pick<
	TableController,
	"tableId" | "view" | "onChange" | "entries" | "sendBot"
>;

function speakers(view: TableView): Set<Seat> {
	const config = view.table?.config;
	const bots = view.roster?.bots ?? (config ? configuredBotSeats(config) : []);
	const autoplay = view.roster?.autoplaySeats ?? [];
	return new Set(
		bots.filter((seat) => seat !== view.seat && !autoplay.includes(seat)),
	);
}

/**
 * The host's bots say a few words at the table: a greeting, a remark on each finished board, "Screenshot!" at a new
 * leader, and a yawn at a slow player. They speak only through the host's bot binding, which marks the message as a
 * bot's, and they never read a message.
 */
export class BotTalk {
	readonly #controller: Talker;
	readonly #clock: Clock;
	readonly #random: () => number;
	readonly #timers = new Set<number>();
	readonly #yawned = new Set<string>();
	#unsubscribe: (() => void) | undefined;
	#results: number | undefined;
	#greeted = false;
	#slow: { readonly key: string; readonly timer: number } | undefined;
	#last: string | undefined;

	constructor(controller: Talker, clock: Clock, random: () => number) {
		this.#controller = controller;
		this.#clock = clock;
		this.#random = random;
	}

	start(): void {
		if (this.#unsubscribe) return;
		this.#unsubscribe = this.#controller.onChange(() => this.#check());
		this.#check();
	}

	stop(): void {
		this.#unsubscribe?.();
		this.#unsubscribe = undefined;
		for (const timer of this.#timers) this.#clock.clearTimeout(timer);
		this.#timers.clear();
		this.#slow = undefined;
	}

	get #voice(): Voice {
		return this.#last === undefined
			? { random: this.#random }
			: { random: this.#random, last: this.#last };
	}

	#check(): void {
		const view = this.#controller.view();
		if (!view.hosting || !view.ready || !view.table) return;
		const state = parseBridgeState(view.table.state, this.#controller.tableId);
		if (!state) return;
		const bots = speakers(view);
		this.#boardEnd(state, bots);
		this.#greet(state, bots);
		this.#watch(state, view, bots);
	}

	#boardEnd(state: BridgeState, bots: ReadonlySet<Seat>): void {
		const count = state.results.length;
		const seen = this.#results;
		this.#results = count;
		if (seen === undefined || count <= seen) return;
		const result = state.results.at(-1);
		const board = state.board;
		if (!result || board?.number !== result.number) return;
		const hcp = {} as Record<Seat, number>;
		for (const seat of SEATS)
			hcp[seat] = countHandPoints("hcp", board.deal[seat]).raw;
		const people = new Set(SEATS.filter((seat) => !bots.has(seat)));
		this.#say(
			boardRemark(
				{
					contract: result.contract,
					tricks: result.declarerTricks,
					scoreNS: result.scoreNS,
					hcp,
					bots,
					people,
				},
				this.#voice,
			),
			PAUSE_MS,
		);
		this.#say(
			leadRemark(
				totals(state.results.slice(0, -1)),
				totals(state.results),
				count,
				bots,
				this.#voice,
			),
			2 * PAUSE_MS,
		);
	}

	#greet(state: BridgeState, bots: ReadonlySet<Seat>): void {
		const board = state.board;
		if (
			this.#greeted ||
			state.results.length > 0 ||
			board?.number !== 1 ||
			board.calls.length > 0
		)
			return;
		this.#greeted = true;
		const spoken = this.#controller
			.entries()
			.some(
				(entry) =>
					entry.kind === "cmd" &&
					isChatEvent(entry.event) &&
					entry.event.bot === true,
			);
		if (!spoken) this.#say(greeting(bots, this.#voice), PAUSE_MS);
	}

	#watch(state: BridgeState, view: TableView, bots: ReadonlySet<Seat>): void {
		const board = state.board;
		const status = board ? boardStatus(board) : undefined;
		let key: string | undefined;
		let actor: Seat | undefined;
		if (
			board &&
			status?.phase === "play" &&
			!requestWaiting(state) &&
			!state.claimResult
		) {
			actor = status.actor;
			const robot = view.roster?.bots.includes(actor) ?? bots.has(actor);
			const here =
				actor === view.seat ||
				(view.roster?.peers.some((binding) => binding.seat === actor) ?? false);
			if (!robot && here && !this.#yawned.has(`${board.number}:${actor}`))
				key = `${board.number}:${board.cards.length}:${actor}`;
		}
		if (key === this.#slow?.key) return;
		if (this.#slow) {
			this.#clock.clearTimeout(this.#slow.timer);
			this.#timers.delete(this.#slow.timer);
		}
		this.#slow = undefined;
		if (key === undefined || actor === undefined || !board) return;
		const slow = actor;
		const timer = this.#clock.setTimeout(() => {
			this.#timers.delete(timer);
			this.#slow = undefined;
			this.#yawned.add(`${board.number}:${slow}`);
			this.#say(sleepy(slow, bots, this.#voice), 0);
		}, SLOW_MS);
		this.#timers.add(timer);
		this.#slow = { key, timer };
	}

	#say(remark: Remark | undefined, delay: number): void {
		if (!remark) return;
		this.#last = remark.text;
		const payload = chatPayload(this.#controller.tableId, remark.text);
		if (delay === 0) {
			void this.#controller.sendBot(remark.seat, payload);
			return;
		}
		const timer = this.#clock.setTimeout(() => {
			this.#timers.delete(timer);
			void this.#controller.sendBot(remark.seat, payload);
		}, delay);
		this.#timers.add(timer);
	}
}
