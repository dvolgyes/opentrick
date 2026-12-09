import { describe, expect, it } from "vitest";
import type { Authority } from "../../src/p2p/authority";
import { RosterBindings } from "../../src/p2p/bindings";
import { HOST_LOST_MS } from "../../src/p2p/limits";
import type { Binding, Roster } from "../../src/p2p/wire";
import type { Seat } from "../../src/protocol";
import { AUTH_1, AUTH_2 } from "./p2p-fixtures";

const AUTH_3: Authority = { ...AUTH_1, term: 3 };

function bound(seat: Seat, peer = `peer-${seat}`): Binding {
	return { peer, seat, gen: 1 };
}

function roster(auth: Authority, peers: readonly Binding[]): Roster {
	return { k: "roster", auth, seats: [], peers, bots: [], autoplaySeats: [] };
}

const ALL = [bound("N"), bound("E"), bound("S"), bound("W")];

describe("RosterBindings", () => {
	it("has no roster and no bindings before a roster", () => {
		expect(new RosterBindings().roster(0)).toBeNull();
		expect(new RosterBindings().at(0)).toEqual([]);
	});

	it("gives the latest roster with the kept bindings", () => {
		const bindings = new RosterBindings();
		bindings.take(roster(AUTH_1, ALL), 0);
		const next = { ...roster(AUTH_2, [bound("E")]), bots: ["W" as const] };
		bindings.take(next, 1_000);
		expect(bindings.roster(1_000)).toEqual({
			...next,
			peers: [bound("E"), bound("N"), bound("S"), bound("W")],
		});
		expect(bindings.roster(1_000 + HOST_LOST_MS)).toEqual(next);
	});

	it("keeps the seats that a new host has not listed yet", () => {
		const bindings = new RosterBindings();
		bindings.take(roster(AUTH_1, ALL), 0);
		bindings.take(roster(AUTH_2, [bound("E")]), 1_000);
		expect(bindings.at(1_000)).toEqual([
			bound("E"),
			bound("N"),
			bound("S"),
			bound("W"),
		]);
		bindings.take(roster(AUTH_2, [bound("E"), bound("S")]), 1_200);
		expect(bindings.at(1_200)).toEqual([
			bound("E"),
			bound("S"),
			bound("N"),
			bound("W"),
		]);
	});

	it("ends a binding at once when the same host removes it", () => {
		const bindings = new RosterBindings();
		bindings.take(roster(AUTH_1, ALL), 0);
		bindings.take(roster(AUTH_1, [bound("N"), bound("E"), bound("W")]), 500);
		expect(bindings.at(500)).toEqual([bound("N"), bound("E"), bound("W")]);
	});

	it("ends a kept binding HOST_LOST_MS after the first roster of the new host", () => {
		const bindings = new RosterBindings();
		bindings.take(roster(AUTH_1, ALL), 0);
		bindings.take(roster(AUTH_2, [bound("E")]), 1_000);
		bindings.take(roster(AUTH_2, [bound("E")]), 15_000);
		expect(bindings.at(1_000 + HOST_LOST_MS - 1)).toHaveLength(4);
		expect(bindings.at(1_000 + HOST_LOST_MS)).toEqual([bound("E")]);
	});

	it("does not bring an ended binding back at the next host change", () => {
		const bindings = new RosterBindings();
		bindings.take(roster(AUTH_1, ALL), 0);
		bindings.take(roster(AUTH_2, [bound("E")]), 1_000);
		const later = 1_000 + HOST_LOST_MS;
		bindings.take(roster(AUTH_3, [bound("N", "peer-N2")]), later);
		expect(bindings.at(later)).toEqual([bound("N", "peer-N2"), bound("E")]);
	});

	it("drops the old page of a seat that the new host binds to another page", () => {
		const bindings = new RosterBindings();
		bindings.take(roster(AUTH_1, ALL), 0);
		const next = [bound("N", "peer-N2"), bound("S", "peer-S2")];
		bindings.take(roster(AUTH_2, next), 1_000);
		expect(bindings.at(1_000)).toEqual([...next, bound("E"), bound("W")]);
	});

	it("drops the old seat of a page that the new host binds to another seat", () => {
		const bindings = new RosterBindings();
		bindings.take(roster(AUTH_1, [bound("N"), bound("S")]), 0);
		bindings.take(roster(AUTH_2, [bound("W", "peer-S")]), 1_000);
		expect(bindings.at(1_000)).toEqual([bound("W", "peer-S"), bound("N")]);
	});

	it("does not bring a seat back that the new host listed and then removed", () => {
		const bindings = new RosterBindings();
		bindings.take(roster(AUTH_1, ALL), 0);
		bindings.take(roster(AUTH_2, [bound("E"), bound("S")]), 1_000);
		bindings.take(roster(AUTH_2, [bound("E")]), 2_000);
		expect(bindings.at(2_000)).toEqual([bound("E"), bound("N"), bound("W")]);
	});

	it("keeps the bindings of two hosts before over two quick host changes", () => {
		const bindings = new RosterBindings();
		bindings.take(roster(AUTH_1, ALL), 0);
		bindings.take(roster(AUTH_2, [bound("E")]), 1_000);
		bindings.take(roster(AUTH_3, [bound("N", "peer-N2")]), 2_000);
		expect(bindings.at(2_000)).toEqual([
			bound("N", "peer-N2"),
			bound("E"),
			bound("S"),
			bound("W"),
		]);
		expect(bindings.at(2_000 + HOST_LOST_MS)).toEqual([bound("N", "peer-N2")]);
	});
});
