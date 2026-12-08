import { describe, expect, it } from "vitest";
import { mayWhisper, type Secrets } from "../../src/bridge/whisper-rule";
import { SEATS, type Seat } from "../../src/protocol";

function allowed(secrets: Secrets): string[] {
	const pairs: string[] = [];
	for (const from of SEATS)
		for (const to of SEATS)
			if (mayWhisper(secrets, from, to)) pairs.push(`${from}${to}`);
	return pairs;
}

const OPPONENTS = ["NE", "NW", "EN", "ES", "SE", "SW", "WN", "WS"];

describe("who may whisper", () => {
	it("lets every pair whisper while no deal is in progress", () => {
		expect(allowed("none")).toEqual([
			"NE",
			"NS",
			"NW",
			"EN",
			"ES",
			"EW",
			"SN",
			"SE",
			"SW",
			"WN",
			"WE",
			"WS",
		]);
	});

	it("lets only opponents whisper during the auction", () => {
		expect(allowed("auction")).toEqual(OPPONENTS);
	});

	it("lets only opponents whisper in the play until dummy's cards are face up", () => {
		expect(allowed({ dummy: "N", faceUp: false })).toEqual(OPPONENTS);
	});

	it("adds dummy and declarer, but never the two defenders, once dummy's cards are face up", () => {
		const pairs = allowed({ dummy: "N", faceUp: true });
		expect(pairs).toEqual([...OPPONENTS, "NS", "SN"].sort(bySeat));
		expect(pairs).not.toContain("EW");
		expect(pairs).not.toContain("WE");
	});

	it("never lets a seat whisper to itself", () => {
		for (const seat of SEATS)
			expect(mayWhisper("none", seat, seat)).toBe(false);
	});
});

function bySeat(a: string, b: string): number {
	const rank = (pair: string): number =>
		SEATS.indexOf(pair[0] as Seat) * 4 + SEATS.indexOf(pair[1] as Seat);
	return rank(a) - rank(b);
}
