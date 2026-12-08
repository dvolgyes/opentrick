import { describe, expect, it } from "vitest";
import type { Entry } from "../../src/p2p/wire";
import type { JsonObject, Seat } from "../../src/protocol";
import {
	arrivals,
	type ChatInput,
	chatLines,
	NOTHING_READ,
	readMark,
	recipients,
	textSize,
	unread,
	type Whisper,
} from "../../src/ui/chat-model";

const NAMES = { N: "Béla", E: "Cili", S: "Dani", W: "Anna" };
const AUTH = { epoch: 1, host: "W" } as unknown as Entry["auth"];

function entry(seq: number, seat: Seat, event: JsonObject): Entry {
	return {
		seq,
		auth: AUTH,
		prevAuth: seq === 1 ? null : AUTH,
		id: `cmd-${seq}`,
		seat,
		gen: 1,
		kind: "cmd",
		payload: {},
		event,
	};
}

function said(seq: number, seat: Seat, text: string): Entry {
	return entry(seq, seat, {
		type: "event",
		seq,
		commandId: `cmd-${seq}`,
		fromSeat: seat,
		fromName: NAMES[seat],
		text,
	});
}

function input(entries: Entry[], pending: ChatInput["pending"] = []) {
	return { seat: "S" as const, names: NAMES, entries, pending };
}

function whisper(id: number, from: Seat, to: Seat, after: number): Whisper {
	return { id, from, to, text: `whisper ${id}`, after, state: "delivered" };
}

describe("chatLines", () => {
	it("keeps only chat events of the log, in log order", () => {
		const lines = chatLines(
			input([
				said(1, "W", "hello"),
				entry(2, "N", { kind: "deal" }),
				said(3, "E", "hi"),
			]),
			[],
		);
		expect(lines.map((line) => [line.from, line.name, line.text])).toEqual([
			["W", "Anna", "hello"],
			["E", "Cili", "hi"],
		]);
		expect(lines.every((line) => line.to === null)).toBe(true);
	});

	it("marks a line from a bot, so that a browser can hide bot lines", () => {
		const bot = said(2, "E", "GG");
		const lines = chatLines(
			input([
				said(1, "W", "hello"),
				{ ...bot, event: { ...bot.event, bot: true } },
			]),
			[],
		);
		expect(lines.map((line) => line.bot)).toEqual([undefined, true]);
	});

	it("places a whisper after the room messages held when it came", () => {
		const lines = chatLines(
			input([said(1, "W", "one"), said(2, "E", "two"), said(3, "W", "three")]),
			[whisper(2, "S", "N", 3), whisper(1, "N", "S", 1)],
		);
		expect(lines.map((line) => line.key)).toEqual([
			"r1",
			"w1",
			"r2",
			"r3",
			"w2",
		]);
	});

	it("takes the audience from the transport and not from the text", () => {
		const [room] = chatLines(input([said(1, "W", "Whisper to you")]), []);
		const [, private_] = chatLines(input([said(1, "W", "x")]), [
			whisper(1, "N", "S", 1),
		]);
		expect(room?.to).toBeNull();
		expect(private_?.to).toBe("S");
		expect(private_?.toName).toBe(NAMES.S);
	});

	it("puts own messages that are not in the log last, with their state", () => {
		const lines = chatLines(
			input(
				[said(1, "W", "one")],
				[{ id: "a", text: "mine", state: "not-sent", reason: "no host" }],
			),
			[whisper(1, "N", "S", 1)],
		);
		expect(lines.at(-1)).toMatchObject({
			key: "pa",
			from: "S",
			text: "mine",
			state: "not-sent",
			reason: "no host",
		});
	});
});

describe("unread", () => {
	const lines = chatLines(
		input([said(1, "W", "one"), said(2, "S", "mine"), said(3, "E", "three")]),
		[whisper(1, "N", "S", 3), whisper(2, "S", "N", 3)],
	);

	it("counts the lines of other players and names the newest", () => {
		const result = unread(lines, "S", NOTHING_READ);
		expect(result.count).toBe(3);
		expect(result.latest?.key).toBe("w1");
	});

	it("counts room messages and whispers separately from the read mark", () => {
		expect(unread(lines, "S", { seq: 3, whisper: 0 }).count).toBe(1);
		expect(unread(lines, "S", { seq: 1, whisper: 1 }).count).toBe(1);
	});

	it("is empty after everything was read", () => {
		expect(unread(lines, "S", readMark(lines))).toEqual({ count: 0 });
		expect(arrivals(lines, "S", readMark(lines))).toEqual([]);
	});
});

describe("recipients", () => {
	it("lists the left opponent, the partner and the right opponent", () => {
		const list = recipients(
			"S",
			NAMES,
			() => true,
			() => true,
		);
		expect(list.map((item) => [item.seat, item.name])).toEqual([
			["W", "Anna"],
			["N", "Béla"],
			["E", "Cili"],
		]);
	});

	it("omits a player that cannot receive and keeps a forbidden one visible", () => {
		const list = recipients(
			"N",
			NAMES,
			(to) => to !== "E",
			(to) => to !== "S",
		);
		expect(list).toEqual([
			{ seat: "S", name: "Dani", allowed: false },
			{ seat: "W", name: "Anna", allowed: true },
		]);
	});
});

it("steps the tile text size down with the length in code points", () => {
	expect(textSize("GG")).toBe("short");
	expect(textSize("😀".repeat(40))).toBe("short");
	expect(textSize("a".repeat(41))).toBe("medium");
	expect(textSize("a".repeat(110))).toBe("medium");
	expect(textSize("a".repeat(111))).toBe("long");
});
