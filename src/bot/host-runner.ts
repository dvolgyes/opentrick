import { type Action, boardStatus } from "../bridge/engine";
import {
	actionPayload,
	type BridgeState,
	claimVotePayload,
	parseBridgeState,
	pendingUndo,
	resetVotePayload,
	seatSystems,
	tableLegalActions,
	undoVotePayload,
} from "../game/bridge";
import type { TableController } from "../p2p/table";
import {
	type JsonObject,
	type RoomConfig,
	SEATS,
	type Seat,
} from "../protocol";
import type { LocalBidder } from "./bid-network";
import { bidPosition } from "./bid-position";
import { type BidChooser, BrowserBidder } from "./browser-bidder";
import { BrowserPlayEngine, type PlayChooser } from "./browser-play";
import { BotRequestAbortedError } from "./errors";
import { obviousPlay } from "./obvious-play";
import { playTimeMs } from "./play-budget";
import { playPosition } from "./play-position";
import { actionPositionKey } from "./position";
import {
	type BotTiming,
	botTiming,
	minimumActionMs,
	waitForMinimum,
} from "./timing";

export interface HostBotSettings extends Partial<BotTiming> {
	readonly bidder: LocalBidder;
	readonly playTimeMs?: number;
	readonly cardPlayDurationMs?: number;
}

/** The bots' table talk, which runs while the runner runs. */
export interface Talk {
	start(): void;
	stop(): void;
}

export function configuredBotSeats(config: RoomConfig): Seat[] {
	return SEATS.filter((seat) => config.botSetup?.seats.includes(seat) === true);
}

/** Runs host-managed bot decisions in the page that currently owns the host. */
export class HostBotRunner {
	readonly #controller: TableController;
	#settings: Required<HostBotSettings>;
	readonly #onError: () => void;
	readonly #playEngine: PlayChooser;
	readonly #bidEngine: BidChooser;
	#requestAbort = new AbortController();
	readonly #processed = new Set<string>();
	#position: string | undefined;
	#bidder: LocalBidder | undefined;
	#unsubscribe: (() => void) | undefined;
	#running = false;
	#rerun = false;
	#stopped = false;
	#paused = false;
	#playBlocked = false;
	#preparedPlay:
		| { key: string; action: Extract<Action, { type: "play" }>; seat: Seat }
		| undefined;
	readonly #seatOverrides = new Map<Seat, boolean>();
	readonly #talk: Talk | undefined;

	constructor(
		controller: TableController,
		settings: HostBotSettings,
		onError: () => void = () => {},
		playEngine: PlayChooser = new BrowserPlayEngine(),
		bidEngine: BidChooser = new BrowserBidder(),
		talk?: Talk,
	) {
		this.#controller = controller;
		this.#settings = {
			...settings,
			...botTiming(settings),
			playTimeMs: playTimeMs(settings.playTimeMs),
			cardPlayDurationMs: settings.cardPlayDurationMs ?? 0,
		};
		this.#onError = onError;
		this.#playEngine = playEngine;
		this.#bidEngine = bidEngine;
		this.#talk = talk;
	}

	async start(requiredSeats: readonly Seat[] = []): Promise<boolean> {
		const view = this.#controller.view();
		const config = view.table?.config;
		if (!view.hosting || !view.ready || !config) return false;
		for (const seat of requiredSeats) this.#seatOverrides.set(seat, true);
		const seats = this.#activeSeats(
			view.roster?.bots ?? configuredBotSeats(config),
		).filter((seat) => seat !== view.seat && !requiredSeats.includes(seat));
		if (!(await this.#controller.activateBots(seats))) return false;
		this.#unsubscribe = this.#controller.onChange(() => this.#schedule());
		this.#schedule();
		if (!this.#stopped) this.#talk?.start();
		return true;
	}

	stop(): void {
		if (this.#stopped) return;
		this.#stopped = true;
		this.#preparedPlay = undefined;
		this.#requestAbort.abort();
		this.#playEngine.stop();
		this.#bidEngine.stop();
		this.#unsubscribe?.();
		this.#talk?.stop();
	}

	pause(): void {
		this.#paused = true;
		this.#preparedPlay = undefined;
		this.#requestAbort.abort();
	}

	resume(): void {
		if (this.#stopped || !this.#paused) return;
		this.#paused = false;
		this.#requestAbort = new AbortController();
		this.#schedule();
	}

	updateSettings(settings: HostBotSettings): void {
		const budget = playTimeMs(settings.playTimeMs);
		const timing = botTiming(settings);
		if (
			settings.bidder !== this.#settings.bidder ||
			budget !== this.#settings.playTimeMs ||
			settings.cardPlayDurationMs !== this.#settings.cardPlayDurationMs ||
			(Object.keys(timing) as (keyof BotTiming)[]).some(
				(key) => timing[key] !== this.#settings[key],
			)
		) {
			this.#preparedPlay = undefined;
			this.#requestAbort.abort();
			this.#requestAbort = new AbortController();
		}
		if (settings.bidder !== this.#settings.bidder) this.#bidEngine.stop();
		if (budget !== this.#settings.playTimeMs) this.#playEngine.stop();
		this.#settings = {
			...settings,
			...timing,
			playTimeMs: budget,
			cardPlayDurationMs:
				settings.cardPlayDurationMs ?? this.#settings.cardPlayDurationMs,
		};
		this.#schedule();
	}

	setSeatEnabled(seat: Seat, enabled: boolean): void {
		this.#seatOverrides.set(seat, enabled);
		if (!enabled) {
			this.#preparedPlay = undefined;
			this.#requestAbort.abort();
			this.#requestAbort = new AbortController();
		}
		this.#schedule();
	}

	/** Hold delivery, but allow the bot to prepare a card while the table presents the previous play. */
	setPlayBlocked(blocked: boolean): void {
		if (blocked === this.#playBlocked) return;
		this.#playBlocked = blocked;
		if (!blocked) this.#schedule();
	}

	#activeSeats(seats: readonly Seat[]): Seat[] {
		const active = new Set(seats);
		for (const [seat, enabled] of this.#seatOverrides) {
			if (enabled) active.add(seat);
			else active.delete(seat);
		}
		return [...active];
	}

	#schedule(): void {
		if (this.#stopped) return;
		const state = this.#currentState();
		const board = state?.board;
		const bidder = state?.botBidder ?? this.#settings.bidder;
		if (this.#bidder !== undefined && this.#bidder !== bidder) {
			this.#requestAbort.abort();
			this.#requestAbort = new AbortController();
			this.#preparedPlay = undefined;
		}
		this.#bidder = bidder;
		const position = board ? actionPositionKey(board) : undefined;
		if (position !== this.#position) {
			// Undo and reset can revisit an earlier position. Deduplicate only until the board moves.
			this.#position = position;
			this.#processed.clear();
			this.#preparedPlay = undefined;
			this.#requestAbort.abort();
			this.#requestAbort = new AbortController();
		}
		if (requestWaiting(state) && this.#running) {
			// A vote takes priority over a speculative card search at the same board position.
			this.#requestAbort.abort();
			this.#requestAbort = new AbortController();
		}
		const prepared = this.#preparedPlay;
		if (prepared) {
			const view = this.#controller.view();
			const bots =
				view.roster?.bots ??
				(view.table ? configuredBotSeats(view.table.config) : []);
			const seats = this.#activeSeats(bots);
			if (
				!view.hosting ||
				!view.ready ||
				!board ||
				state?.claimResult ||
				requestWaiting(state) ||
				!seats.includes(prepared.seat) ||
				!tableLegalActions(
					board,
					prepared.seat,
					seats,
					view.roster?.autoplaySeats,
				).some(
					(action) =>
						action.type === "play" && action.card === prepared.action.card,
				)
			)
				this.#preparedPlay = undefined;
		}
		if (this.#paused) return;
		if (this.#running) {
			this.#rerun = true;
			return;
		}
		void this.#drive();
	}

	async #drive(): Promise<void> {
		this.#running = true;
		try {
			do {
				this.#rerun = false;
				await this.#step();
			} while (this.#rerun && !this.#stopped && !this.#paused);
		} catch (error) {
			// Engine failures stop affected bots; the room remains playable and the host can retry.
			if (this.#stopped) return;
			if (error instanceof BotRequestAbortedError) {
				this.#rerun = true;
				return;
			}
			this.stop();
			this.#onError();
		} finally {
			this.#running = false;
			if (this.#rerun && !this.#stopped && !this.#paused) this.#schedule();
		}
	}

	async #step(): Promise<void> {
		const view = this.#controller.view();
		if (
			this.#stopped ||
			this.#paused ||
			!view.hosting ||
			!view.ready ||
			!view.table
		)
			return;
		const config = view.table.config;
		const bots = view.roster?.bots ?? configuredBotSeats(config);
		const seats = this.#activeSeats(bots);
		const state = parseBridgeState(view.table.state, this.#controller.tableId);
		if (!state) return;
		const undo = pendingUndo(state, bots, view.roster?.autoplaySeats);
		const systems = seatSystems(state.systems, bots, "other");
		const bidder = state.botBidder ?? this.#settings.bidder;
		for (const seat of seats) {
			const voteKey =
				state.claim?.required.includes(seat) &&
				!state.claim.approved.includes(seat)
					? `claim:${state.claim.id}:${seat}`
					: undo?.required.includes(seat) && !undo.approved.includes(seat)
						? `undo:${undo.id}:${seat}`
						: state.reset?.required.includes(seat) &&
								!state.reset.approved.includes(seat)
							? `reset:${state.reset.id}:${seat}`
							: undefined;
			if (voteKey && !this.#processed.has(voteKey)) {
				this.#processed.add(voteKey);
				// A bot accepts every claim, undo and reset, so that only the human players decide them.
				const payload = state.claim
					? claimVotePayload(this.#controller.tableId, state.claim.id, true)
					: undo
						? undoVotePayload(this.#controller.tableId, undo.id, true)
						: resetVotePayload(
								this.#controller.tableId,
								state.reset?.id ?? "",
								true,
							);
				await this.#send(seat, payload, view.seat);
				return;
			}
		}
		// An accepted claim ends the board, so no seat acts until the next deal.
		if (
			state.claim ||
			state.claimResult ||
			state.undo ||
			state.reset ||
			!state.board
		)
			return;
		for (const seat of seats) {
			const actions = tableLegalActions(
				state.board,
				seat,
				seats,
				view.roster?.autoplaySeats,
			);
			if (actions.length === 0) continue;
			const kind = actions[0]?.type;
			if (!kind) return;
			const key = `${state.board.number}:${actionPositionKey(state.board)}:${seat}`;
			if (this.#processed.has(key)) continue;
			const prepared =
				kind === "play" && this.#preparedPlay?.key === key
					? this.#preparedPlay
					: undefined;
			if (prepared && this.#playBlocked) return;
			if (prepared) this.#preparedPlay = undefined;
			this.#processed.add(key);
			const startedAt = performance.now();
			const signal = this.#requestAbort.signal;
			let decision: Action;
			try {
				if (prepared) {
					decision = prepared.action;
					// The presentation gate can open during a table render; finish that render before sending.
					await Promise.resolve();
				} else if (kind === "play") {
					const position = playPosition(
						state.board,
						seat,
						systems,
						state.bidHistory,
					);
					const card = obviousPlay(position);
					if (card !== undefined) {
						decision = { type: "play", card };
					} else {
						const status = boardStatus(state.board);
						const cardsLeft = status.remaining[position.turn].length;
						const lateHandBudget = Math.min(
							this.#settings.playTimeMs,
							Math.max(2000, this.#settings.cardPlayDurationMs),
						);
						const budget =
							cardsLeft <= 3 ? lateHandBudget : this.#settings.playTimeMs;
						const analysis = await this.#playEngine.choose(
							position,
							signal,
							budget,
						);
						decision = { type: "play", card: analysis.card };
					}
				} else {
					const analysis = await this.#bidEngine.choose(
						bidPosition(state.board, seat),
						bidder,
						signal,
					);
					decision = { type: "call", call: analysis.call };
				}
				if (!prepared)
					await waitForMinimum(
						startedAt,
						minimumActionMs(state.board, kind, this.#settings),
						signal,
					);
			} catch (error) {
				this.#processed.delete(key);
				throw error;
			}
			if (this.#stopped || this.#paused || signal.aborted) {
				this.#processed.delete(key);
				return;
			}
			const current = this.#controller.view();
			if (!current.hosting || !current.ready || current.seat !== view.seat) {
				this.#processed.delete(key);
				return;
			}
			const currentBots = current.roster?.bots ?? configuredBotSeats(config);
			if (!this.#activeSeats(currentBots).includes(seat)) {
				this.#processed.delete(key);
				return;
			}
			const currentState = current.table
				? parseBridgeState(current.table.state, this.#controller.tableId)
				: undefined;
			if (
				!currentState?.board ||
				currentState.claimResult ||
				(kind === "call" &&
					(currentState.botBidder ?? this.#settings.bidder) !== bidder) ||
				actionPositionKey(currentState.board) !== actionPositionKey(state.board)
			) {
				this.#processed.delete(key);
				this.#rerun = true;
				return;
			}
			if (
				tableLegalActions(
					currentState.board,
					seat,
					this.#activeSeats(currentBots),
					current.roster?.autoplaySeats,
				).length === 0
			) {
				this.#processed.delete(key);
				return;
			}
			const action = actions.find((item) =>
				decision.type === "call"
					? item.type === "call" && item.call === decision.call
					: item.type === "play" && item.card === decision.card,
			);
			if (!action) return;
			if (
				action.type === "play" &&
				this.#playBlocked &&
				!requestWaiting(currentState)
			) {
				this.#preparedPlay = { key, action, seat };
				this.#processed.delete(key);
				return;
			}
			// A player can ask for an undo, a claim or a reset while the bot waits for its model, and the host then
			// refuses the bot's action. The bot answers that request first and then chooses again at this position.
			const held =
				requestWaiting(currentState) ||
				!(
					await this.#deliver(
						seat,
						actionPayload(this.#controller.tableId, state.board, action),
						view.seat,
					)
				).ok;
			if (held) {
				if (!requestWaiting(this.#currentState()))
					throw new Error("host rejected local bot action");
				this.#processed.delete(key);
			}
			this.#rerun = true;
			return;
		}
	}

	#currentState(): BridgeState | undefined {
		const table = this.#controller.view().table;
		return table
			? parseBridgeState(table.state, this.#controller.tableId)
			: undefined;
	}

	async #send(
		seat: Seat,
		payload:
			| ReturnType<typeof actionPayload>
			| ReturnType<typeof undoVotePayload>
			| ReturnType<typeof claimVotePayload>
			| ReturnType<typeof resetVotePayload>,
		hostSeat: Seat | null,
	): Promise<void> {
		const result = await this.#deliver(seat, payload, hostSeat);
		if (!result.ok) throw new Error("host rejected local bot action");
		this.#rerun = true;
	}

	#deliver(
		seat: Seat,
		payload: JsonObject,
		hostSeat: Seat | null,
	): Promise<{ readonly ok: boolean }> {
		const table = this.#controller.view().table;
		const covered =
			table?.config.community !== undefined &&
			table.seats.some(
				(row) => row.seat === seat && row.coverBoard !== undefined,
			);
		return seat === hostSeat && !covered
			? this.#controller.send(payload)
			: this.#controller.sendBot(seat, payload);
	}
}

/** True while an undo, a claim or a reset waits for answers; the host refuses calls and cards until then. */
export function requestWaiting(state: BridgeState | undefined): boolean {
	return Boolean(state?.claim || state?.undo || state?.reset);
}
