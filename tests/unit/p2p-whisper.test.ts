import { describe, expect, it } from "vitest";
import {
	MAX_WHISPERS,
	WHISPER_ACK_MS,
	WHISPERS_PER_WINDOW,
} from "../../src/p2p/limits";
import { Whispers } from "../../src/p2p/whisper";
import type { Binding, WhisperFrame } from "../../src/p2p/wire";
import type { Seat } from "../../src/protocol";

const PEER: Readonly<Record<Seat, string>> = {
	N: "peerNorth0123456789a",
	E: "peerEast00123456789a",
	S: "peerSouth0123456789a",
	W: "peerWest00123456789a",
};
const STRANGER = "visitor0123456789abc";

const BINDINGS: readonly Binding[] = [
	{ peer: PEER.N, seat: "N", gen: 3 },
	{ peer: PEER.E, seat: "E", gen: 1 },
	{ peer: PEER.S, seat: "S", gen: 2 },
	{ peer: PEER.W, seat: "W", gen: 5 },
];

interface Sent {
	readonly peer: string;
	readonly frame: WhisperFrame;
}

/** The page of one seat; the test moves its clock and carries its frames. */
function page(seat: Seat, options: { allowed?: boolean; start?: number } = {}) {
	const sent: Sent[] = [];
	const state = {
		now: 0,
		after: 7,
		allowed: options.allowed ?? true,
		bindings: BINDINGS,
		connected: Object.values(PEER),
		changes: 0,
	};
	const whispers = new Whispers(
		{
			bindings: () => state.bindings,
			connected: () => state.connected,
			self: () => {
				const own = state.bindings.find((item) => item.peer === PEER[seat]);
				return own ? { seat: own.seat, gen: own.gen } : null;
			},
			send: (peer, frame) => sent.push({ peer, frame }),
			now: () => state.now,
			after: () => state.after,
			allowed: () => state.allowed,
			change: () => {
				state.changes += 1;
			},
		},
		options.start ?? 1000,
	);
	return { seat, whispers, sent, state };
}

type Page = ReturnType<typeof page>;

/** Delivers what `from` sent and not yet delivered to `to`, as the mesh does. */
function carry(from: Page, to: Page): void {
	for (const { peer, frame } of from.sent.splice(0))
		if (peer === PEER[to.seat]) to.whispers.receive(PEER[from.seat], frame);
}

function whisper(id: number, text = "psst"): WhisperFrame {
	return { k: "whisper", id, to: "E", toGen: 1, fromGen: 3, text };
}

describe("a whisper between two pages", () => {
	it("goes only to the peer of the addressed seat, and both pages keep it after the acknowledgement", () => {
		const n = page("N");
		const e = page("E");
		expect(n.whispers.send("E", "  Lead a heart?  ")).toEqual({ ok: true });
		expect(n.sent).toEqual([
			{
				peer: PEER.E,
				frame: {
					k: "whisper",
					id: 1000,
					to: "E",
					toGen: 1,
					fromGen: 3,
					text: "Lead a heart?",
				},
			},
		]);
		expect(n.whispers.list()).toEqual([
			{
				id: 1,
				from: "N",
				to: "E",
				text: "Lead a heart?",
				after: 7,
				state: "sending",
			},
		]);

		carry(n, e);
		expect(e.whispers.list()).toEqual([
			{
				id: 1,
				from: "N",
				to: "E",
				text: "Lead a heart?",
				after: 7,
				state: "delivered",
			},
		]);
		expect(e.state.changes).toBe(1);
		carry(e, n);
		expect(n.whispers.list()[0]?.state).toBe("delivered");
	});

	it("names the sender by the roster binding of the sending peer, not by the frame", () => {
		const e = page("E");
		e.whispers.receive(PEER.S, { ...whisper(1), fromGen: 2 });
		expect(e.whispers.list()[0]?.from).toBe("S");
	});

	it("says Not delivered when no acknowledgement comes, and Send again delivers once", () => {
		const n = page("N");
		const e = page("E");
		n.whispers.send("E", "psst");
		const lost = n.sent.splice(0);
		n.state.now = WHISPER_ACK_MS - 1;
		n.whispers.tick();
		expect(n.whispers.list()[0]?.state).toBe("sending");
		n.state.now = WHISPER_ACK_MS;
		n.whispers.tick();
		expect(n.whispers.list()[0]?.state).toBe("not-delivered");

		n.whispers.again(1);
		expect(n.whispers.list()[0]?.state).toBe("sending");
		expect(n.sent[0]?.frame).toEqual(lost[0]?.frame);
		carry(n, e);
		e.whispers.receive(PEER.N, lost[0]?.frame as WhisperFrame);
		expect(e.whispers.list()).toHaveLength(1);
		expect(e.sent).toHaveLength(2);
		carry(e, n);
		expect(n.whispers.list()[0]?.state).toBe("delivered");
	});

	it("does not send again a whisper that the rule forbids now, so a deal that started meanwhile stays private", () => {
		const n = page("N");
		n.whispers.send("E", "psst");
		n.sent.splice(0);
		n.state.now = WHISPER_ACK_MS;
		n.whispers.tick();
		n.state.allowed = false;
		n.whispers.again(1);
		expect(n.sent).toEqual([]);
		expect(n.whispers.list()[0]?.state).toBe("not-delivered");
	});

	it("acknowledges a repeat of a whisper that it holds, also when the rule forbids a whisper now", () => {
		const n = page("N");
		const e = page("E");
		n.whispers.send("E", "psst");
		carry(n, e);
		e.sent.splice(0);
		n.state.now = WHISPER_ACK_MS;
		n.whispers.tick();
		e.state.allowed = false;
		n.whispers.again(1);
		carry(n, e);
		expect(e.whispers.list()).toHaveLength(1);
		carry(e, n);
		expect(n.whispers.list()[0]?.state).toBe("delivered");
	});

	it("says Not delivered for a whisper without an acknowledgement when the table closes", () => {
		const n = page("N");
		const e = page("E");
		n.whispers.send("E", "one");
		carry(n, e);
		carry(e, n);
		n.whispers.send("E", "two");
		const changes = n.state.changes;
		n.whispers.close();
		expect(n.whispers.list().map((item) => item.state)).toEqual([
			"delivered",
			"not-delivered",
		]);
		expect(n.state.changes).toBe(changes + 1);
	});

	it("takes a whisper with a known number from another page of the seat as a new whisper", () => {
		const e = page("E");
		e.whispers.receive(PEER.N, whisper(1000, "one"));
		e.state.bindings = BINDINGS.map((item) =>
			item.seat === "N" ? { ...item, peer: STRANGER } : item,
		);
		e.whispers.receive(STRANGER, whisper(1000, "two"));
		expect(e.whispers.list().map((item) => item.text)).toEqual(["one", "two"]);
	});

	it("does not treat the first whisper of a page that loaded again as a repeat", () => {
		const e = page("E");
		const before = page("N", { start: 1000 });
		const after = page("N", { start: 2000 });
		before.whispers.send("E", "one");
		carry(before, e);
		after.whispers.send("E", "two");
		carry(after, e);
		expect(e.whispers.list().map((item) => item.text)).toEqual(["one", "two"]);
	});
});

describe("what a sender cannot do", () => {
	it("refuses a whisper that the rule forbids, to a seat without a connected page, or with bad text", () => {
		const forbidden = page("N", { allowed: false });
		expect(forbidden.whispers.send("S", "psst")).toEqual({
			ok: false,
			reason: "not-allowed",
		});
		const n = page("N");
		n.state.connected = [PEER.N, PEER.S];
		expect(n.whispers.send("E", "psst")).toEqual({
			ok: false,
			reason: "not-connected",
		});
		expect(n.whispers.reachable("E")).toBe(false);
		expect(n.whispers.reachable("S")).toBe(true);
		expect(n.whispers.reachable("N")).toBe(false);
		expect(n.whispers.send("S", "   ")).toEqual({
			ok: false,
			reason: "message is empty",
		});
		n.state.bindings = BINDINGS.filter((item) => item.seat !== "N");
		expect(n.whispers.send("S", "psst")).toEqual({
			ok: false,
			reason: "not-seated",
		});
		expect(forbidden.sent).toEqual([]);
		expect(n.sent).toEqual([]);
		expect(n.whispers.list()).toEqual([]);
	});
});

describe("what a receiver drops", () => {
	it("drops a frame from a peer without a binding, with an old generation, or for another seat or generation", () => {
		const e = page("E");
		e.whispers.receive(STRANGER, whisper(1));
		e.whispers.receive(PEER.N, { ...whisper(2), fromGen: 2 });
		e.whispers.receive(PEER.N, { ...whisper(3), to: "S" });
		e.whispers.receive(PEER.N, { ...whisper(4), toGen: 9 });
		e.whispers.receive(PEER.E, { ...whisper(5), fromGen: 1 });
		expect(e.whispers.list()).toEqual([]);
		expect(e.sent).toEqual([]);
		expect(e.state.changes).toBe(0);
	});

	it("drops a whisper that the rule forbids on the receiver's own game state, even when a changed sender sends it", () => {
		const e = page("E", { allowed: false });
		e.whispers.receive(PEER.N, whisper(1));
		expect(e.whispers.list()).toEqual([]);
		expect(e.sent).toEqual([]);
	});

	it("drops text that a room message could not carry", () => {
		const e = page("E");
		e.whispers.receive(PEER.N, whisper(1, "x".repeat(501)));
		e.whispers.receive(PEER.N, whisper(2, "a\u0000b"));
		e.whispers.receive(PEER.N, whisper(3, "   "));
		expect(e.whispers.list()).toEqual([]);
	});

	it("keeps at most a fixed number of whispers from one seat in a time window", () => {
		const e = page("E");
		for (let id = 1; id <= WHISPERS_PER_WINDOW + 3; id += 1)
			e.whispers.receive(PEER.N, whisper(id));
		expect(e.whispers.list()).toHaveLength(WHISPERS_PER_WINDOW);
		expect(e.sent).toHaveLength(WHISPERS_PER_WINDOW);
		e.whispers.receive(PEER.S, { ...whisper(1), fromGen: 2 });
		expect(e.whispers.list()).toHaveLength(WHISPERS_PER_WINDOW + 1);
	});

	it("holds a bounded number of whispers and forgets the oldest", () => {
		const e = page("E");
		for (let id = 1; id <= MAX_WHISPERS + 5; id += 1) {
			e.state.now += 60_000;
			e.whispers.receive(PEER.N, whisper(id, `m${id}`));
		}
		const list = e.whispers.list();
		expect(list).toHaveLength(MAX_WHISPERS);
		expect(list[0]?.text).toBe("m6");
		expect(list.at(-1)?.text).toBe(`m${MAX_WHISPERS + 5}`);
	});

	it("ignores an acknowledgement from a seat other than the receiver of the whisper", () => {
		const n = page("N");
		n.whispers.send("E", "psst");
		n.whispers.receive(PEER.S, {
			k: "whisper-ack",
			id: 1000,
			to: "N",
			toGen: 3,
			fromGen: 2,
		});
		expect(n.whispers.list()[0]?.state).toBe("sending");
	});
});
