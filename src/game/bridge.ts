import { cryptoRandomBelow, dealCards, type RandomBelow } from "../bridge/deal";
import {
	type Action,
	applyAction,
	type Board,
	type BoardResult,
	boardStatus,
	createBoard,
	legalActions,
	parseAction,
	parseBoard,
	parseBoardResult,
	rewindBoard,
	scoreBoard,
	scoreBoardAtDeclarerTricks,
	type UndoPosition,
	undoPosition,
} from "../bridge/engine";
import { POINT_SYSTEMS, type PointSystem } from "../bridge/hand-points";
import {
	applyCallRecord,
	type CallRecords,
	parseCallRecords,
} from "../call/record";
import { isCommandId } from "../ids";
import {
	APPLICATION_FEATURES,
	DEFAULT_BOT_SETUP,
	isNonNegativeInteger,
	isObject,
	isPlayerName,
	isSeat,
	type JsonObject,
	LOCAL_BIDDERS,
	type LocalBidder,
	PROTOCOL_VERSION,
	SEAT_NAMES,
	SEATS,
	type Seat,
} from "../protocol";
import { checkMessageText } from "./chat";
import type { ApplyContext, ApplyResult, GameModule } from "./module";

/** The human partner controls a robot declarer's two hands unless autoplay controls that pair. */
export function declarerController(
	board: Board,
	bots: Iterable<Seat> = [],
	autoplaySeats: Iterable<Seat> = [],
): Seat | undefined {
	const status = boardStatus(board);
	if (!status.contract || !status.dummy) return undefined;
	const automated = new Set(bots);
	return automated.has(status.contract.declarer) &&
		!automated.has(status.dummy) &&
		!new Set(autoplaySeats).has(status.contract.declarer)
		? status.dummy
		: status.contract.declarer;
}

export function tableActor(
	board: Board,
	bots: Iterable<Seat> = [],
	autoplaySeats: Iterable<Seat> = [],
): Seat | undefined {
	const status = boardStatus(board);
	if (status.phase !== "play" || status.actor !== status.contract.declarer)
		return status.actor;
	return declarerController(board, bots, autoplaySeats);
}

/** Legal bridge actions assigned to the table's current human or robot controller. */
export function tableLegalActions(
	board: Board,
	seat: Seat,
	bots: Iterable<Seat> = [],
	autoplaySeats: Iterable<Seat> = [],
): Action[] {
	if (tableActor(board, bots, autoplaySeats) !== seat) return [];
	const actor = boardStatus(board).actor;
	return actor === undefined ? [] : legalActions(board, actor);
}

/**
 * Milestone 2: one bridge table with duplicate scoring, plus the chat of milestone 1.
 *
 * The state holds the current board in full and the result of every finished board; earlier boards live
 * only in the accepted commands. Commands:
 * - `{type: "chat", text}`: a message, as in the chat module.
 * - `{type: "deal", board}`: the host deals the next board, whose dealer is fixed by its number.
 * - `{type: "call", board, at, call}` and `{type: "play", board, at, card}`: one action, where `at` is the
 *   number of calls and cards before it. A command chosen on an older view of the table is rejected, so a
 *   delayed command never lands in a later position.
 * - `{type: "media", version, prefs, form}`: the sender's call status (src/call/record.ts); the stored record
 *   also gets the holder of the sender's seat (`ApplyContext.holder`).
 * - `{type: "system", system}`: the bidding system of the sender's seat, one of POINT_SYSTEMS.
 * - `{type: "bot-bidder", bidder}`: the host-selected bot bidding engine.
 * Events: `{fromName, text}` for chat, `{kind: "deal", board, finished?}` with the full new board and, when it
 * replaces one, the replaced board with the names and robot seats at the table then (FinishedBoard),
 * `{kind: "call", board, call, origin}` and `{kind: "play", board, hand, card}`, where `hand` is the seat that
 * held the card (dummy when declarer plays from dummy), `{kind: "media", seat, version}` and
 * `{kind: "system", seat, system}`.
 * The host enforces who may send the bot-engine command before it reaches this module.
 *
 * Each deal needs all four seats present (`ApplyContext.present`): a player or a robot at each, so the bidding never
 * starts at a table with an empty seat. A reset while a seat is away keeps no board, and the first deal waits. A call
 * or a card needs nobody else: only the seat to act sends a call or a card, so the game stops only while that seat is
 * away. A chat message, a call status or a bidding system needs nobody. The rules come first, so an action that the rules reject
 * keeps its own reason; an action that only waits for a player is marked `waiting`.
 */

export type BridgeState = {
	readonly v: typeof PROTOCOL_VERSION;
	readonly roomId: string;
	readonly game: "bridge";
	readonly messages: number;
	/** First dealer for this game's clockwise dealer sequence; omitted for the standard North start. */
	readonly startingDealer?: Seat;
	readonly board: Board | null;
	readonly results: readonly BoardResult[];
	/** An undo request blocks new game actions until it is approved, rejected, or cancelled. */
	readonly undo: UndoRequest | null;
	/** A claim request blocks play until every required opponent accepts or one rejects it. */
	readonly claim: ClaimRequest | null;
	/** The accepted claim that ended the current board, if any. */
	readonly claimResult: AcceptedClaim | null;
	/** A reset request blocks game actions until every present player approves or one rejects it. */
	readonly reset?: ResetRequest | null;
	/** Each seat's latest call status. */
	readonly media: CallRecords;
	/** The bidding system that each seat's player chose; a seat without one has sent none. */
	readonly systems: Partial<Record<Seat, PointSystem>>;
	/** The seat holder that declared each system; absent in older game records. */
	readonly systemHolders?: Partial<Record<Seat, string>>;
	/** The host-selected bidding engine; absent in games saved before this field existed. */
	readonly botBidder?: LocalBidder;
	/** The controller and declared system at each call; null means the origin is unknown. */
	readonly bidHistory?: readonly (BidOrigin | null)[];
};

export type BidOrigin =
	| { readonly controller: "bot" }
	| { readonly controller: "seat"; readonly system?: PointSystem };

export interface UndoRequest extends UndoPosition {
	readonly id: string;
	readonly board: number;
	readonly requester: Seat;
	readonly required: readonly Seat[];
	readonly approved: readonly Seat[];
}

export interface ClaimRequest {
	readonly id: string;
	readonly board: number;
	readonly requester: Seat;
	/** Number of remaining tricks the requester claims for their partnership. */
	readonly tricks: number;
	readonly required: readonly Seat[];
	readonly approved: readonly Seat[];
}

export interface AcceptedClaim {
	readonly id: string;
	readonly board: number;
	readonly requester: Seat;
	readonly tricks: number;
	readonly result: BoardResult;
}

export interface ResetRequest {
	readonly id: string;
	readonly requester: Seat;
	readonly required: readonly Seat[];
	readonly approved: readonly Seat[];
}

const TABLE_ACTIONS: readonly unknown[] = ["deal", "call", "play"];

/** Restores a stored table. Its board is replayed, and each finished board must have its result. */
export function parseBridgeState(
	state: JsonObject,
	roomId: string,
): BridgeState | undefined {
	if (
		state.v !== PROTOCOL_VERSION ||
		state.roomId !== roomId ||
		state.game !== "bridge"
	)
		return undefined;
	if (!isNonNegativeInteger(state.messages) || !Array.isArray(state.results))
		return undefined;
	const startingDealer =
		state.startingDealer === undefined
			? "N"
			: isSeat(state.startingDealer)
				? state.startingDealer
				: undefined;
	if (!startingDealer) return undefined;
	const board =
		state.board === null ? null : parseBoard(state.board, startingDealer);
	if (board === undefined) return undefined;
	const results: BoardResult[] = [];
	for (const item of state.results) {
		const result = parseBoardResult(item);
		if (result === undefined || result.number !== results.length + 1)
			return undefined;
		results.push(result);
	}
	const undo = parseUndoRequest(state.undo, board);
	const claim = parseClaimRequest(state.claim, board);
	const claimResult = parseAcceptedClaim(state.claimResult, board);
	const reset = parseResetRequest(state.reset);
	if (
		undo === undefined ||
		claim === undefined ||
		claimResult === undefined ||
		reset === undefined
	)
		return undefined;
	if ([undo, claim, reset].filter((request) => request !== null).length > 1)
		return undefined;
	if (claimResult !== null && (undo !== null || claim !== null))
		return undefined;
	const finished =
		board === null
			? 0
			: boardStatus(board).phase === "complete" || claimResult !== null
				? board.number
				: board.number - 1;
	if (results.length !== finished) return undefined;
	if (claimResult && results.at(-1)?.number !== claimResult.board)
		return undefined;
	if (
		claimResult &&
		JSON.stringify(results.at(-1)) !== JSON.stringify(claimResult.result)
	)
		return undefined;
	const media = parseCallRecords(state.media);
	if (media === undefined) return undefined;
	const systems = parseSystems(state.systems);
	if (systems === undefined) return undefined;
	const systemHolders = parseSystemHolders(state.systemHolders);
	if (systemHolders === undefined) return undefined;
	const botBidder = state.botBidder;
	if (
		botBidder !== undefined &&
		!LOCAL_BIDDERS.includes(botBidder as LocalBidder)
	)
		return undefined;
	const bidHistory = parseBidHistory(
		state.bidHistory,
		board?.calls.length ?? 0,
	);
	if (bidHistory === undefined) return undefined;
	return {
		v: PROTOCOL_VERSION,
		roomId,
		game: "bridge",
		messages: state.messages,
		...(startingDealer === "N" ? {} : { startingDealer }),
		board,
		results,
		undo,
		claim,
		claimResult,
		reset,
		media,
		systems,
		systemHolders,
		...(botBidder === undefined ? {} : { botBidder: botBidder as LocalBidder }),
		bidHistory,
	};
}

function parseSystemHolders(
	value: unknown,
): Partial<Record<Seat, string>> | undefined {
	if (value === undefined) return {};
	if (!isObject(value)) return undefined;
	const holders: Partial<Record<Seat, string>> = {};
	for (const [seat, holder] of Object.entries(value)) {
		if (
			!isSeat(seat) ||
			typeof holder !== "string" ||
			holder.length === 0 ||
			holder.length > 64
		)
			return undefined;
		holders[seat] = holder;
	}
	return holders;
}

function parseBidHistory(
	value: unknown,
	count: number,
): (BidOrigin | null)[] | undefined {
	if (value === undefined) return Array.from({ length: count }, () => null);
	if (!Array.isArray(value) || value.length !== count) return undefined;
	const result: (BidOrigin | null)[] = [];
	for (const item of value) {
		if (item === null) result.push(null);
		else if (
			isObject(item) &&
			item.controller === "bot" &&
			item.system === undefined
		)
			result.push({ controller: "bot" });
		else if (
			isObject(item) &&
			item.controller === "seat" &&
			(item.system === undefined || isPointSystem(item.system))
		)
			result.push({
				controller: "seat",
				...(item.system === undefined
					? {}
					: { system: item.system as PointSystem }),
			});
		else return undefined;
	}
	return result;
}

/** Learned bots do not declare a guide system. */
export const BOT_SYSTEM: PointSystem = "other";

/**
 * The system of each seat: bots use BOT_SYSTEM, whatever an earlier player of their seat sent, and a human seat uses
 * the system it sent, if any.
 */
export function seatSystems(
	systems: Partial<Record<Seat, PointSystem>>,
	bots: Iterable<Seat>,
	botSystem: PointSystem = BOT_SYSTEM,
): Partial<Record<Seat, PointSystem>> {
	const result = { ...systems };
	for (const seat of bots) result[seat] = botSystem;
	return result;
}

/** A state stored before the bidding systems has none. */
function parseSystems(
	value: unknown,
): Partial<Record<Seat, PointSystem>> | undefined {
	if (value === undefined) return {};
	if (!isObject(value)) return undefined;
	const systems: Partial<Record<Seat, PointSystem>> = {};
	for (const [seat, system] of Object.entries(value)) {
		if (!isSeat(seat) || !isPointSystem(system)) return undefined;
		systems[seat] = system;
	}
	return systems;
}

function isPointSystem(value: unknown): value is PointSystem {
	return (POINT_SYSTEMS as readonly unknown[]).includes(value);
}

function parseResetRequest(value: unknown): ResetRequest | null | undefined {
	if (value === undefined || value === null) return null;
	if (!isObject(value)) return undefined;
	const { id, requester, required, approved } = value;
	if (
		!isCommandId(id) ||
		!isSeat(requester) ||
		!Array.isArray(required) ||
		required.length === 0 ||
		!required.every(isSeat) ||
		required.includes(requester) ||
		new Set(required).size !== required.length ||
		!Array.isArray(approved) ||
		!approved.every(isSeat) ||
		new Set(approved).size !== approved.length ||
		approved.some((seat) => !required.includes(seat))
	)
		return undefined;
	return { id, requester, required: [...required], approved: [...approved] };
}

function auctionOpen(board: Board): boolean {
	const status = boardStatus(board);
	return (
		status.phase === "auction" ||
		(status.phase === "complete" && status.contract === null)
	);
}

function samePartnership(a: Seat, b: Seat): boolean {
	return (a === "N" || a === "S") === (b === "N" || b === "S");
}

/** Requests store the sender's seat; dummy's actions belong to the declarer. */
function requestActor(board: Board, requester: Seat): Seat {
	const status = boardStatus(board);
	return status.dummy === requester && status.contract
		? status.contract.declarer
		: requester;
}

function canRequestForActor(board: Board, context: ApplyContext): boolean {
	return (
		requestActor(board, context.seat) === context.seat ||
		declarerController(board, context.bots, context.autoplaySeats) ===
			context.seat
	);
}

function claimApprovers(board: Board, requester: Seat): Seat[] | undefined {
	const status = boardStatus(board);
	if (status.phase !== "play" || status.contract.declarer !== requester)
		return undefined;
	// The declarer can claim at any turn of the play; both defenders decide.
	return SEATS.filter((seat) => !samePartnership(seat, requester));
}

function claimedResult(
	board: Board,
	requester: Seat,
	tricks: number,
): BoardResult | undefined {
	const status = boardStatus(board);
	if (status.phase !== "play" || status.contract === null) return undefined;
	const remaining = 13 - status.tricks.length;
	if (!isNonNegativeInteger(tricks) || tricks > remaining) return undefined;
	const nsClaims = requester === "N" || requester === "S";
	const tricksNS = status.tricksNS + (nsClaims ? tricks : remaining - tricks);
	const declarerTricks =
		status.contract.declarer === "N" || status.contract.declarer === "S"
			? tricksNS
			: 13 - tricksNS;
	return scoreBoardAtDeclarerTricks(board, status.contract, declarerTricks);
}

function parseClaimRequest(
	value: unknown,
	board: Board | null,
): ClaimRequest | null | undefined {
	if (value === undefined || value === null) return null;
	if (!isObject(value) || board === null) return undefined;
	const { id, board: number, requester, tricks, required, approved } = value;
	if (
		!isCommandId(id) ||
		number !== board.number ||
		!isSeat(requester) ||
		!isNonNegativeInteger(tricks) ||
		!Array.isArray(required) ||
		!required.every(isSeat) ||
		new Set(required).size !== required.length ||
		!Array.isArray(approved) ||
		!approved.every(isSeat) ||
		new Set(approved).size !== approved.length
	)
		return undefined;
	const approvers = claimApprovers(board, requestActor(board, requester));
	if (
		!approvers ||
		!claimedResult(board, requester, tricks) ||
		JSON.stringify(required) !== JSON.stringify(approvers) ||
		approved.some((seat) => !approvers.includes(seat))
	)
		return undefined;
	return {
		id,
		board: number,
		requester,
		tricks,
		required: [...required],
		approved: [...approved],
	};
}

function parseAcceptedClaim(
	value: unknown,
	board: Board | null,
): AcceptedClaim | null | undefined {
	if (value === undefined || value === null) return null;
	if (!isObject(value) || board === null) return undefined;
	const { id, board: number, requester, tricks, result: rawResult } = value;
	if (
		!isCommandId(id) ||
		number !== board.number ||
		!isSeat(requester) ||
		!isNonNegativeInteger(tricks)
	)
		return undefined;
	const result = claimedResult(board, requester, tricks);
	const parsed = parseBoardResult(rawResult);
	if (!result || !parsed || JSON.stringify(result) !== JSON.stringify(parsed))
		return undefined;
	return { id, board: number, requester, tricks, result };
}

function undoApprovers(
	board: Board,
	requester: Seat,
	position: UndoPosition,
): Seat[] | undefined {
	if (auctionOpen(board) || position.calls < board.calls.length)
		return SEATS.filter((seat) => !samePartnership(seat, requester));
	const status = boardStatus(board);
	if (status.contract === null || status.contract === undefined)
		return undefined;
	if (status.dummy === requester) return undefined;
	return SEATS.filter((seat) => !samePartnership(seat, requester));
}

function isDefenderCardUndo(
	board: Board,
	requester: Seat,
	position: UndoPosition,
): boolean {
	if (position.calls !== board.calls.length) return false;
	const { dummy } = boardStatus(board);
	return dummy !== undefined && !samePartnership(dummy, requester);
}

/** Projects legacy card undos onto the current controller; new requests already store their voter. */
export function pendingUndo(
	state: BridgeState,
	bots?: Iterable<Seat>,
	autoplaySeats?: Iterable<Seat>,
): UndoRequest | null {
	const { board, undo } = state;
	if (
		!board ||
		!undo ||
		undo.required.length !== 2 ||
		!isDefenderCardUndo(board, undo.requester, undo)
	)
		return undo;
	const controller = declarerController(board, bots, autoplaySeats);
	return controller ? { ...undo, required: [controller], approved: [] } : undo;
}

function parseUndoRequest(
	value: unknown,
	board: Board | null,
): UndoRequest | null | undefined {
	if (value === undefined || value === null) return null;
	if (!isObject(value) || board === null) return undefined;
	const {
		id,
		board: number,
		requester,
		calls,
		cards,
		required,
		approved,
	} = value;
	if (
		!isCommandId(id) ||
		number !== board.number ||
		!isSeat(requester) ||
		!isNonNegativeInteger(calls) ||
		!isNonNegativeInteger(cards) ||
		!Array.isArray(required) ||
		!required.every(isSeat) ||
		new Set(required).size !== required.length ||
		!Array.isArray(approved) ||
		!approved.every(isSeat) ||
		new Set(approved).size !== approved.length
	)
		return undefined;
	const actor = requestActor(board, requester);
	const position = undoPosition(board, actor, requester);
	const approvers = position && undoApprovers(board, actor, position);
	if (
		!position ||
		!approvers ||
		calls !== position.calls ||
		cards !== position.cards ||
		(JSON.stringify(required) !== JSON.stringify(approvers) &&
			!(
				required.length === 1 &&
				required.every((seat) => approvers.includes(seat)) &&
				isDefenderCardUndo(board, actor, position)
			)) ||
		approved.some((seat) => !required.includes(seat))
	)
		return undefined;
	return {
		id,
		board: number,
		requester,
		calls,
		cards,
		required: [...required],
		approved: [...approved],
	};
}

/** The bidding system of the sender's seat. */
export function systemPayload(roomId: string, system: PointSystem): JsonObject {
	return { v: PROTOCOL_VERSION, roomId, type: "system", system };
}

export function botBidderPayload(
	roomId: string,
	bidder: LocalBidder,
): JsonObject {
	return { v: PROTOCOL_VERSION, roomId, type: "bot-bidder", bidder };
}

export function dealPayload(roomId: string, board: number): JsonObject {
	return { v: PROTOCOL_VERSION, roomId, type: "deal", board };
}

/** A call or play at the current position of `board`. */
export function actionPayload(
	roomId: string,
	board: Board,
	action: Action,
): JsonObject {
	const position = {
		v: PROTOCOL_VERSION,
		roomId,
		board: board.number,
		at: board.calls.length + board.cards.length,
	};
	return action.type === "call"
		? { ...position, type: "call", call: action.call }
		: { ...position, type: "play", card: action.card };
}

export function undoRequestPayload(roomId: string, board: number): JsonObject {
	return { v: PROTOCOL_VERSION, roomId, type: "undo-request", board };
}

export function undoVotePayload(
	roomId: string,
	requestId: string,
	approve: boolean,
): JsonObject {
	return { v: PROTOCOL_VERSION, roomId, type: "undo-vote", requestId, approve };
}

export function undoCancelPayload(
	roomId: string,
	requestId: string,
): JsonObject {
	return { v: PROTOCOL_VERSION, roomId, type: "undo-cancel", requestId };
}

export function claimRequestPayload(
	roomId: string,
	board: number,
	tricks: number,
): JsonObject {
	return { v: PROTOCOL_VERSION, roomId, type: "claim-request", board, tricks };
}

export function claimVotePayload(
	roomId: string,
	requestId: string,
	approve: boolean,
): JsonObject {
	return {
		v: PROTOCOL_VERSION,
		roomId,
		type: "claim-vote",
		requestId,
		approve,
	};
}

export function resetRequestPayload(roomId: string): JsonObject {
	return { v: PROTOCOL_VERSION, roomId, type: "reset-request" };
}

export function resetVotePayload(
	roomId: string,
	requestId: string,
	approve: boolean,
): JsonObject {
	return {
		v: PROTOCOL_VERSION,
		roomId,
		type: "reset-vote",
		requestId,
		approve,
	};
}

export function resetCancelPayload(
	roomId: string,
	requestId: string,
): JsonObject {
	return { v: PROTOCOL_VERSION, roomId, type: "reset-cancel", requestId };
}

/** Deal, call and play commands, as opposed to chat. */
export function isTableCommand(payload: unknown): boolean {
	return isObject(payload) && TABLE_ACTIONS.includes(payload.type);
}

/** Chat commands, as opposed to table actions and call status. */
export function isChatCommand(payload: unknown): boolean {
	return isObject(payload) && payload.type === "chat";
}

/** Chat events (`{fromName, text}`): every other event has a `kind`. */
export function isChatEvent(event: JsonObject): boolean {
	return event.kind === undefined;
}

/** Points scored by each side: a positive board score goes to North-South, a negative one to East-West. */
export function totals(results: readonly BoardResult[]): {
	ns: number;
	ew: number;
} {
	let ns = 0;
	let ew = 0;
	for (const { scoreNS } of results) {
		if (scoreNS > 0) ns += scoreNS;
		else ew -= scoreNS;
	}
	return { ns, ew };
}

function reject(reason: string): ApplyResult {
	return { ok: false, reason };
}

function accept(event: JsonObject, state: BridgeState): ApplyResult {
	return { ok: true, event, state };
}

/**
 * "Waiting for East, South and West to come back" when seats of `needed` are not present; undefined when all
 * are. The table screen shows the same text before the host would refuse the action.
 */
export function waitingText(
	needed: readonly Seat[],
	present: readonly Seat[],
): string | undefined {
	const names = needed
		.filter((seat) => !present.includes(seat))
		.map((seat) => SEAT_NAMES[seat]);
	const last = names.pop();
	if (last === undefined) return undefined;
	const list = names.length > 0 ? `${names.join(", ")} and ${last}` : last;
	return `Waiting for ${list} to come back`;
}

function absence(
	needed: readonly Seat[],
	present: readonly Seat[],
): ApplyResult | undefined {
	const reason = waitingText(needed, present);
	return reason === undefined
		? undefined
		: { ok: false, reason, waiting: true };
}

function applyChat(
	state: BridgeState,
	context: ApplyContext,
	payload: JsonObject,
): ApplyResult {
	const check = checkMessageText(payload.text);
	if (!check.ok) return check;
	return accept(
		{
			fromName: context.config.names[context.seat],
			text: check.text,
			...(context.isBot === true ? { bot: true } : {}),
		},
		{ ...state, messages: state.messages + 1 },
	);
}

function applyMedia(
	state: BridgeState,
	context: ApplyContext,
	payload: JsonObject,
): ApplyResult {
	const { seat } = context;
	const applied = applyCallRecord(state.media, seat, context.holder, payload);
	if (!applied.ok) return reject(applied.reason);
	return accept(
		{ kind: "media", seat, version: applied.record.version },
		{ ...state, media: applied.records },
	);
}

/** The seat comes from the command row, never from the payload. */
function applySystem(
	state: BridgeState,
	context: ApplyContext,
	payload: JsonObject,
): ApplyResult {
	const { system } = payload;
	if (!isPointSystem(system)) return reject("not a known bidding system");
	const { seat } = context;
	return accept(
		{ kind: "system", seat, system },
		{
			...state,
			systems: { ...state.systems, [seat]: system },
			systemHolders: { ...state.systemHolders, [seat]: context.holder },
		},
	);
}

function applyBotBidder(state: BridgeState, payload: JsonObject): ApplyResult {
	if (!LOCAL_BIDDERS.includes(payload.bidder as LocalBidder))
		return reject("not a known bot engine");
	const bidder = payload.bidder as LocalBidder;
	return accept(
		{ kind: "bot-bidder", bidder },
		{ ...state, botBidder: bidder },
	);
}

/** A board as the deal after it recorded it, with who sat at each seat then. */
export interface FinishedBoard {
	readonly board: Board;
	readonly names: Readonly<Record<Seat, string>>;
	readonly bots: readonly Seat[];
}

/** Restores a recorded board; undefined unless its play replays and each name and robot seat is valid. */
export function parseFinishedBoard(
	value: unknown,
	startingDealer?: Seat,
): FinishedBoard | undefined {
	if (!isObject(value) || !isObject(value.names) || !Array.isArray(value.bots))
		return undefined;
	const { names, bots } = value;
	const board = parseBoard(value.board, startingDealer);
	if (!board || !SEATS.every((seat) => isPlayerName(names[seat])))
		return undefined;
	if (!bots.every(isSeat) || new Set(bots).size !== bots.length)
		return undefined;
	return {
		board,
		names: Object.fromEntries(
			SEATS.map((seat) => [seat, names[seat]]),
		) as Record<Seat, string>,
		bots,
	};
}

function applyDeal(
	state: BridgeState,
	context: ApplyContext,
	payload: JsonObject,
	randomBelow: RandomBelow,
): ApplyResult {
	const requested = payload.board;
	if (!isNonNegativeInteger(requested))
		return reject("deal command has no board number");
	const current = state.board;
	const next = (current?.number ?? 0) + 1;
	if (requested < next) return reject(`board ${requested} is already dealt`);
	if (
		current &&
		boardStatus(current).phase !== "complete" &&
		state.claimResult === null
	)
		return reject(`board ${current.number} is not over`);
	if (requested !== next) return reject(`the next board is board ${next}`);
	const waiting = absence(SEATS, context.present);
	if (waiting) return waiting;
	const board = createBoard(next, dealCards(randomBelow), state.startingDealer);
	const finished: FinishedBoard | undefined = current
		? {
				board: current,
				names: context.config.names,
				bots: SEATS.filter((seat) => context.bots?.includes(seat)),
			}
		: undefined;
	return accept(
		{ kind: "deal", board, ...(finished ? { finished } : {}) },
		{ ...state, board, claimResult: null, bidHistory: [] },
	);
}

function applyTableAction(
	state: BridgeState,
	context: ApplyContext,
	payload: JsonObject,
): ApplyResult {
	const board = state.board;
	if (!board) return reject("no board has been dealt");
	if (!isNonNegativeInteger(payload.board) || !isNonNegativeInteger(payload.at))
		return reject("command has no table position");
	if (
		payload.board !== board.number ||
		payload.at !== board.calls.length + board.cards.length
	)
		return reject("the table has moved on since this action was chosen");
	const action = parseAction(payload);
	if (!action)
		return reject(
			payload.type === "call" ? "not a valid call" : "not a valid card",
		);
	const { turn: hand, actor } = boardStatus(board);
	const controller = tableActor(board, context.bots, context.autoplaySeats);
	if (
		action.type === "play" &&
		controller !== actor &&
		controller !== context.seat
	)
		return reject("it is not your turn");
	const applied = applyAction(
		board,
		action.type === "play" && controller !== actor && actor !== undefined
			? actor
			: context.seat,
		action,
	);
	if (!applied.ok) return reject(applied.reason);
	const next = applied.board;
	const result = scoreBoard(next);
	const origin: BidOrigin = context.isBot
		? { controller: "bot" }
		: {
				controller: "seat",
				...(state.systemHolders?.[context.seat] !== context.holder ||
				state.systems[context.seat] === undefined
					? {}
					: { system: state.systems[context.seat] }),
			};
	const event =
		action.type === "call"
			? { kind: "call", board: board.number, call: action.call, origin }
			: { kind: "play", board: board.number, hand, card: action.card };
	return accept(event, {
		...state,
		board: next,
		...(action.type === "call"
			? {
					bidHistory: [...(state.bidHistory ?? []), origin],
				}
			: {}),
		results: result ? [...state.results, result] : state.results,
	});
}

function canUseUndo(context: ApplyContext, seats: readonly Seat[]): boolean {
	return seats.every((seat) =>
		context.features?.get(seat)?.includes(APPLICATION_FEATURES.bridgeUndo),
	);
}

function applyUndoRequest(
	state: BridgeState,
	context: ApplyContext,
	payload: JsonObject,
): ApplyResult {
	const board = state.board;
	if (!board) return reject("no board has been dealt");
	if (!isNonNegativeInteger(payload.board) || payload.board !== board.number)
		return reject("the board has changed since undo was chosen");
	if (state.undo || state.claim || state.reset)
		return reject("another game request is already waiting for answers");
	if (state.claimResult)
		return reject("the board ended with an accepted claim");
	const actor = requestActor(board, context.seat);
	const position = canRequestForActor(board, context)
		? undoPosition(board, actor, context.seat)
		: undefined;
	const opponents = position && undoApprovers(board, actor, position);
	if (!position || !opponents)
		return reject("you have no bid or card to take back");
	const controller = isDefenderCardUndo(board, actor, position)
		? declarerController(board, context.bots, context.autoplaySeats)
		: undefined;
	const required = controller ? [controller] : opponents;
	const waiting = absence(required, context.present);
	if (waiting) return waiting;
	if (!canUseUndo(context, [context.seat, ...required]))
		return reject("all opponents must use a version that supports undo");
	const undo: UndoRequest = {
		id: context.commandId,
		board: board.number,
		requester: context.seat,
		...position,
		required,
		approved: [],
	};
	return accept(
		{ kind: "undo-requested", board: board.number, requester: context.seat },
		{ ...state, undo },
	);
}

function canUseClaim(context: ApplyContext, seats: readonly Seat[]): boolean {
	return seats.every((seat) =>
		context.features?.get(seat)?.includes(APPLICATION_FEATURES.bridgeClaim),
	);
}

function canUseReset(context: ApplyContext, seats: readonly Seat[]): boolean {
	return seats.every((seat) =>
		context.features?.get(seat)?.includes(APPLICATION_FEATURES.bridgeReset),
	);
}

/** Board 1 when all four seats are present, as for any deal; otherwise no board, and the first deal waits. */
function resetGame(
	state: BridgeState,
	present: readonly Seat[],
	randomBelow: RandomBelow,
): BridgeState {
	return {
		...state,
		board:
			absence(SEATS, present) === undefined
				? createBoard(1, dealCards(randomBelow), state.startingDealer)
				: null,
		results: [],
		bidHistory: [],
		undo: null,
		claim: null,
		claimResult: null,
		reset: null,
	};
}

function applyResetRequest(
	state: BridgeState,
	context: ApplyContext,
	randomBelow: RandomBelow,
): ApplyResult {
	if (state.undo || state.claim || state.reset)
		return reject("another game request is already waiting for answers");
	const present = [...new Set(context.present)];
	if (!present.includes(context.seat))
		return reject("your seat is not present at the table");
	if (!canUseReset(context, present))
		return reject("all present players must use a version that supports reset");
	const required = present.filter((seat) => seat !== context.seat);
	if (required.length === 0) {
		const next = resetGame(state, present, randomBelow);
		return accept(
			{ kind: "reset-applied", requester: context.seat, board: next.board },
			next,
		);
	}
	const reset: ResetRequest = {
		id: context.commandId,
		requester: context.seat,
		required,
		approved: [],
	};
	return accept(
		{ kind: "reset-requested", requester: context.seat, required },
		{ ...state, reset },
	);
}

function applyResetVote(
	state: BridgeState,
	context: ApplyContext,
	payload: JsonObject,
	randomBelow: RandomBelow,
): ApplyResult {
	const pending = state.reset;
	if (!pending || payload.requestId !== pending.id)
		return reject("there is no matching reset request");
	if (!pending.required.includes(context.seat))
		return reject("your seat is not asked to approve this reset");
	if (!canUseReset(context, [context.seat]))
		return reject("reload this page to decide reset requests");
	if (typeof payload.approve !== "boolean")
		return reject("reset decision must accept or reject");
	if (pending.approved.includes(context.seat))
		return reject("your seat has already approved this reset");
	if (!payload.approve)
		return accept(
			{ kind: "reset-rejected", by: context.seat },
			{ ...state, reset: null },
		);
	const approved = [...pending.approved, context.seat];
	if (pending.required.every((seat) => approved.includes(seat))) {
		const next = resetGame(state, context.present, randomBelow);
		return accept(
			{
				kind: "reset-applied",
				requester: pending.requester,
				board: next.board,
			},
			next,
		);
	}
	return accept(
		{ kind: "reset-approved", by: context.seat },
		{ ...state, reset: { ...pending, approved } },
	);
}

function applyResetCancel(
	state: BridgeState,
	context: ApplyContext,
	payload: JsonObject,
): ApplyResult {
	const pending = state.reset;
	if (!pending || payload.requestId !== pending.id)
		return reject("there is no matching reset request");
	if (pending.requester !== context.seat)
		return reject("only the requester can cancel this reset");
	return accept({ kind: "reset-cancelled" }, { ...state, reset: null });
}

function applyClaimRequest(
	state: BridgeState,
	context: ApplyContext,
	payload: JsonObject,
): ApplyResult {
	const board = state.board;
	if (!board) return reject("no board has been dealt");
	if (!isNonNegativeInteger(payload.board) || payload.board !== board.number)
		return reject("the board has changed since the claim was chosen");
	if (state.undo || state.claim || state.reset)
		return reject("another game request is already waiting for answers");
	if (state.claimResult)
		return reject("the board ended with an accepted claim");
	if (typeof payload.tricks !== "number")
		return reject("claim has no trick count");
	const required = canRequestForActor(board, context)
		? claimApprovers(board, requestActor(board, context.seat))
		: undefined;
	if (!required) return reject("only the declarer can claim");
	const result = claimedResult(board, context.seat, payload.tricks);
	if (!result) return reject("you cannot claim that many tricks now");
	const waiting = absence(required, context.present);
	if (waiting) return waiting;
	if (!canUseClaim(context, [context.seat, ...required]))
		return reject("all opponents must use a version that supports claims");
	// Every seat's page reads the stored claim, and an older page refuses a claim of no tricks.
	if (
		payload.tricks === 0 &&
		!SEATS.every((seat) =>
			context.features
				?.get(seat)
				?.includes(APPLICATION_FEATURES.bridgeClaimNone),
		)
	)
		return reject(
			"all players must use a version that supports claiming no tricks",
		);
	// An older page refuses a claim made while a defender is to play.
	if (
		boardStatus(board).actor !== context.seat &&
		!SEATS.every((seat) =>
			context.features
				?.get(seat)
				?.includes(APPLICATION_FEATURES.bridgeClaimAnyTurn),
		)
	)
		return reject(
			"all players must use a version that supports claiming on a defender's turn",
		);
	const claim: ClaimRequest = {
		id: context.commandId,
		board: board.number,
		requester: context.seat,
		tricks: payload.tricks,
		required,
		approved: [],
	};
	return accept(
		{
			kind: "claim-requested",
			board: board.number,
			requester: context.seat,
			tricks: claim.tricks,
		},
		{ ...state, claim },
	);
}

function applyClaimVote(
	state: BridgeState,
	context: ApplyContext,
	payload: JsonObject,
): ApplyResult {
	const pending = state.claim;
	if (!pending || payload.requestId !== pending.id)
		return reject("there is no matching claim request");
	if (!pending.required.includes(context.seat))
		return reject("your seat is not asked to decide this claim");
	if (!canUseClaim(context, [context.seat]))
		return reject("reload this page to decide claim requests");
	if (typeof payload.approve !== "boolean")
		return reject("claim decision must accept or reject");
	if (pending.approved.includes(context.seat))
		return reject("your seat has already accepted this claim");
	if (!payload.approve)
		return accept(
			{ kind: "claim-rejected", board: pending.board, by: context.seat },
			{ ...state, claim: null },
		);
	const approved = [...pending.approved, context.seat];
	if (pending.required.every((seat) => approved.includes(seat))) {
		const board = state.board;
		if (!board || board.number !== pending.board)
			return reject("the board changed while the claim was waiting");
		const result = claimedResult(board, pending.requester, pending.tricks);
		if (!result) return reject("the game moved while the claim was waiting");
		const claimResult: AcceptedClaim = {
			id: pending.id,
			board: board.number,
			requester: pending.requester,
			tricks: pending.tricks,
			result,
		};
		return accept(
			{
				kind: "claim-accepted",
				board: board.number,
				requester: pending.requester,
				tricks: pending.tricks,
				result,
			},
			{
				...state,
				claim: null,
				claimResult,
				results: [...state.results, result],
			},
		);
	}
	return accept(
		{ kind: "claim-approved", board: pending.board, by: context.seat },
		{ ...state, claim: { ...pending, approved } },
	);
}

function applyUndoVote(
	state: BridgeState,
	context: ApplyContext,
	payload: JsonObject,
): ApplyResult {
	const pending = pendingUndo(state, context.bots, context.autoplaySeats);
	if (!pending || payload.requestId !== pending.id)
		return reject("there is no matching undo request");
	if (!pending.required.includes(context.seat))
		return reject("your seat is not asked to approve this undo");
	if (!canUseUndo(context, [context.seat]))
		return reject("reload this page to approve undo requests");
	if (typeof payload.approve !== "boolean")
		return reject("undo vote must approve or reject");
	if (pending.approved.includes(context.seat))
		return reject("your seat has already approved this undo");
	if (!payload.approve)
		return accept(
			{ kind: "undo-rejected", board: pending.board, by: context.seat },
			{ ...state, undo: null },
		);
	const approved = [...pending.approved, context.seat];
	if (pending.required.every((seat) => approved.includes(seat))) {
		const board = state.board;
		if (!board || board.number !== pending.board)
			return reject("the board changed while undo was waiting");
		const position = undoPosition(
			board,
			requestActor(board, pending.requester),
			pending.requester,
		);
		if (
			!position ||
			position.calls !== pending.calls ||
			position.cards !== pending.cards
		)
			return reject("the game moved while undo was waiting");
		const rewound = rewindBoard(board, pending);
		return accept(
			{
				kind: "undo-applied",
				board: board.number,
				calls: pending.calls,
				cards: pending.cards,
			},
			{
				...state,
				board: rewound,
				bidHistory: state.bidHistory?.slice(0, pending.calls),
				results: state.results.filter((result) => result.number < board.number),
				undo: null,
			},
		);
	}
	return accept(
		{ kind: "undo-approved", board: pending.board, by: context.seat },
		{ ...state, undo: { ...pending, approved } },
	);
}

function applyUndoCancel(
	state: BridgeState,
	context: ApplyContext,
	payload: JsonObject,
): ApplyResult {
	const pending = state.undo;
	if (!pending || payload.requestId !== pending.id)
		return reject("there is no matching undo request");
	if (pending.requester !== context.seat)
		return reject("only the requester can cancel this undo");
	return accept(
		{ kind: "undo-cancelled", board: pending.board },
		{ ...state, undo: null },
	);
}

/** The table's rules. `randomBelow` shuffles each deal; it is the only source of randomness. */
export function createBridgeModule(randomBelow: RandomBelow): GameModule {
	return {
		initialState(roomId, config) {
			const botSeats = config.botSetup?.seats ?? [];
			const startingDealer =
				botSeats.length === 3
					? SEATS.find((seat) => !botSeats.includes(seat))
					: "N";
			const state: BridgeState = {
				v: PROTOCOL_VERSION,
				roomId,
				game: "bridge",
				messages: 0,
				...(startingDealer === undefined || startingDealer === "N"
					? {}
					: { startingDealer }),
				board: null,
				results: [],
				undo: null,
				claim: null,
				claimResult: null,
				reset: null,
				media: {},
				systems: {},
				botBidder: config.botSetup?.bidder ?? DEFAULT_BOT_SETUP.bidder,
			};
			return state;
		},

		isState(state, roomId) {
			return parseBridgeState(state, roomId) !== undefined;
		},

		apply(state, context, payload) {
			const table = parseBridgeState(state, context.roomId);
			if (!table) return reject("room state is not a bridge table");
			if (!isObject(payload)) return reject("command is not an object");
			if (payload.v !== PROTOCOL_VERSION)
				return reject("unsupported protocol version");
			if (payload.roomId !== context.roomId)
				return reject("command is for another room");
			if (
				(table.undo || table.claim || table.reset) &&
				["deal", "call", "play", "claim-request"].includes(String(payload.type))
			)
				return reject("a game request is waiting for answers");
			if (
				table.claimResult &&
				["call", "play", "claim-request"].includes(String(payload.type))
			)
				return reject("the board ended with an accepted claim");
			switch (payload.type) {
				case "chat":
					return applyChat(table, context, payload);
				case "deal":
					return applyDeal(table, context, payload, randomBelow);
				case "call":
				case "play":
					return applyTableAction(table, context, payload);
				case "undo-request":
					return applyUndoRequest(table, context, payload);
				case "undo-vote":
					return applyUndoVote(table, context, payload);
				case "undo-cancel":
					return applyUndoCancel(table, context, payload);
				case "claim-request":
					return applyClaimRequest(table, context, payload);
				case "claim-vote":
					return applyClaimVote(table, context, payload);
				case "reset-request":
					return applyResetRequest(table, context, randomBelow);
				case "reset-vote":
					return applyResetVote(table, context, payload, randomBelow);
				case "reset-cancel":
					return applyResetCancel(table, context, payload);
				case "media":
					return applyMedia(table, context, payload);
				case "system":
					return applySystem(table, context, payload);
				case "bot-bidder":
					return applyBotBidder(table, payload);
				default:
					return reject("unknown command type");
			}
		},
		whileAutoplay: isChatCommand,
	};
}

export const bridgeModule: GameModule = createBridgeModule(cryptoRandomBelow);
