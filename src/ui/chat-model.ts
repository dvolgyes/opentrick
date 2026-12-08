import { isChatEvent } from "../game/bridge";
import { parseChatEvent } from "../game/chat";
import type { Entry } from "../p2p/wire";
import { SEATS, type Seat } from "../protocol";
import type { PendingLine, PendingState } from "./model";

/** Pure model of the conversation: room messages from the log, whispers from page memory, and own unsent messages. */

export type WhisperState = "sending" | "delivered" | "not-delivered";

/** A private message between this seat and one other seat. It never enters the log. */
export interface Whisper {
	/** The order among the whispers of this page. */
	readonly id: number;
	readonly from: Seat;
	readonly to: Seat;
	readonly text: string;
	/** The last log entry that this page held when the whisper arrived or was written. */
	readonly after: number;
	readonly state: WhisperState;
}

export type LineState = "delivered" | PendingState | "not-delivered";

export interface ChatLine {
	readonly key: string;
	readonly from: Seat;
	readonly name: string;
	readonly text: string;
	/** The receiver of a whisper; null for a room message. The transport sets it, never the text. */
	readonly to: Seat | null;
	readonly state: LineState;
	readonly reason?: string;
	/** The log position of a room message. */
	readonly seq?: number;
	/** The id of a whisper. */
	readonly whisper?: number;
}

export interface ChatInput {
	readonly seat: Seat;
	readonly names: Readonly<Record<Seat, string>>;
	readonly entries: readonly Entry[];
	readonly pending: readonly PendingLine[];
}

function whisperLine(input: ChatInput, whisper: Whisper): ChatLine {
	return {
		key: `w${whisper.id}`,
		from: whisper.from,
		name: input.names[whisper.from],
		text: whisper.text,
		to: whisper.to,
		state: whisper.state,
		whisper: whisper.id,
	};
}

/**
 * The conversation, oldest first: each whisper follows the room messages that this page held when the whisper
 * came; own messages that are not in the log come last.
 */
export function chatLines(
	input: ChatInput,
	whispers: readonly Whisper[],
): ChatLine[] {
	const lines: ChatLine[] = [];
	const private_ = [...whispers].sort((a, b) => a.id - b.id);
	let next = 0;
	for (const entry of input.entries) {
		if (entry.kind !== "cmd" || !isChatEvent(entry.event)) continue;
		for (; next < private_.length; next += 1) {
			const whisper = private_[next] as Whisper;
			if (whisper.after >= entry.seq) break;
			lines.push(whisperLine(input, whisper));
		}
		const event = parseChatEvent(entry.event);
		lines.push({
			key: `r${entry.seq}`,
			from: entry.seat,
			name: event?.fromName ?? input.names[entry.seat],
			text: event?.text ?? "",
			to: null,
			state: "delivered",
			seq: entry.seq,
		});
	}
	for (const whisper of private_.slice(next))
		lines.push(whisperLine(input, whisper));
	for (const line of input.pending) {
		lines.push({
			key: `p${line.id}`,
			from: input.seat,
			name: input.names[input.seat],
			text: line.text,
			to: null,
			state: line.state,
			...(line.reason === undefined ? {} : { reason: line.reason }),
		});
	}
	return lines;
}

/** How far this player has read: the last room message and the last whisper. */
export interface ReadMark {
	readonly seq: number;
	readonly whisper: number;
}

export const NOTHING_READ: ReadMark = { seq: 0, whisper: 0 };

export function readMark(lines: readonly ChatLine[]): ReadMark {
	let seq = 0;
	let whisper = 0;
	for (const line of lines) {
		seq = Math.max(seq, line.seq ?? 0);
		whisper = Math.max(whisper, line.whisper ?? 0);
	}
	return { seq, whisper };
}

function isUnread(line: ChatLine, seat: Seat, mark: ReadMark): boolean {
	if (line.from === seat) return false;
	if (line.seq !== undefined) return line.seq > mark.seq;
	return line.whisper !== undefined && line.whisper > mark.whisper;
}

export interface Unread {
	readonly count: number;
	/** The newest unread line; its `to` says whether the badge takes the whisper sign. */
	readonly latest?: ChatLine;
}

export function unread(
	lines: readonly ChatLine[],
	seat: Seat,
	mark: ReadMark,
): Unread {
	const fresh = lines.filter((line) => isUnread(line, seat, mark));
	const latest = fresh.at(-1);
	return latest === undefined ? { count: 0 } : { count: fresh.length, latest };
}

/** The lines that arrived from other players after `mark`, oldest first. */
export function arrivals(
	lines: readonly ChatLine[],
	seat: Seat,
	mark: ReadMark,
): ChatLine[] {
	return lines.filter((line) => isUnread(line, seat, mark));
}

export interface Recipient {
	readonly seat: Seat;
	readonly name: string;
	/** False while the whisper rule forbids this player; the choice stays visible with its reason. */
	readonly allowed: boolean;
}

function around(seat: Seat, steps: number): Seat {
	return SEATS[(SEATS.indexOf(seat) + steps) % SEATS.length] as Seat;
}

/**
 * The players this seat can whisper to, in table order: left opponent, partner, right opponent. A player that
 * cannot receive a whisper (a bot, a browser that is not connected) is not offered.
 */
export function recipients(
	seat: Seat,
	names: Readonly<Record<Seat, string>>,
	reachable: (to: Seat) => boolean,
	allowed: (to: Seat) => boolean,
): Recipient[] {
	return [1, 2, 3]
		.map((steps) => around(seat, steps))
		.filter(reachable)
		.map((to) => ({ seat: to, name: names[to], allowed: allowed(to) }));
}

/** What a player said, as the sender's tile or the phone bubble shows it for a short time. */
export interface Said {
	readonly from: Seat;
	/** The sender as the table names the seat, for example "W - Anna". */
	readonly label: string;
	readonly text: string;
	/** True for a message that only this player received; it comes from the transport, never from the text. */
	readonly whisper: boolean;
}

export type TextSize = "short" | "medium" | "long";

/** The type size step of a message on a tile: short text is set large. */
export function textSize(text: string): TextSize {
	const length = [...text].length;
	if (length <= 40) return "short";
	return length <= 110 ? "medium" : "long";
}
