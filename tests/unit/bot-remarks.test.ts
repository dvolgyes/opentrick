import { describe, expect, it } from "vitest";
import {
	type BoardEnd,
	boardRemark,
	greeting,
	LINES,
	leadRemark,
	need,
	sleepy,
} from "../../src/bot/remarks";
import type { Contract } from "../../src/bridge/rules";
import { checkMessageText } from "../../src/game/chat";
import { SEATS, type Seat } from "../../src/protocol";

const first = { random: () => 0 };

function contract(
	text: `${number}${string}`,
	declarer: Seat,
	doubling: Contract["doubling"] = "",
): Contract {
	return {
		level: Number(text[0]) as Contract["level"],
		strain: text.slice(1) as Contract["strain"],
		declarer,
		doubling,
	};
}

/** A board end with N-S holding `ns` points and E-W the rest; North and South are bots unless said otherwise. */
function end(
	played: Contract | null,
	tricks: number,
	ns: number,
	seats: { bots?: Seat[]; people?: Seat[] } = {},
): BoardEnd {
	const bots = new Set<Seat>(seats.bots ?? ["N", "S"]);
	const people = new Set(
		seats.people ?? SEATS.filter((seat) => !bots.has(seat)),
	);
	const north = Math.ceil(ns / 2);
	const east = Math.ceil((40 - ns) / 2);
	const made = played === null ? 0 : tricks - played.level - 6;
	const sign =
		played === null ? 0 : ["N", "S"].includes(played.declarer) ? 1 : -1;
	return {
		contract: played,
		tricks,
		scoreNS: played === null ? 0 : sign * (made >= 0 ? 100 : -50),
		hcp: { N: north, S: ns - north, E: east, W: 40 - ns - east },
		bots,
		people,
	};
}

describe("need", () => {
	it.each([
		["1C", 20],
		["2S", 22],
		["3D", 23],
		["3NT", 25],
		["4H", 25],
		["4S", 25],
		["4C", 26],
		["4NT", 25],
		["5D", 28],
		["6C", 33],
		["7NT", 37],
	] as const)("needs the usual points for %s", (text, points) => {
		expect(need(contract(text, "N"))).toBe(points);
	});
});

describe("boardRemark", () => {
	it("brags when a bot declarer makes a game well below the points", () => {
		expect(boardRemark(end(contract("3NT", "N"), 9, 22), first)).toEqual({
			seat: "N",
			text: LINES.brag[0],
		});
	});

	it("calls the opponents cowards when a bot declarer goes down in game and they had more points", () => {
		expect(boardRemark(end(contract("4S", "S"), 9, 19), first)).toEqual({
			seat: "S",
			text: LINES.cowards[0],
		});
	});

	it("says it was easy when a bot declarer makes the contract well over the points", () => {
		expect(boardRemark(end(contract("2H", "N"), 8, 27), first)).toEqual({
			seat: "N",
			text: LINES.easy[0],
		});
		expect(boardRemark(end(contract("2H", "N"), 8, 26), first)?.text).not.toBe(
			LINES.easy[0],
		);
	});

	it("cheers a slam of the bot side and a grand slam louder", () => {
		expect(boardRemark(end(contract("6S", "N"), 12, 33), first)?.text).toBe(
			LINES.slam[0],
		);
		expect(boardRemark(end(contract("7S", "N"), 13, 37), first)?.text).toBe(
			LINES.grand[0],
		);
	});

	it("thanks for the double when a bot declarer makes a doubled contract", () => {
		expect(boardRemark(end(contract("2H", "N", "X"), 8, 22), first)?.text).toBe(
			LINES.doubled[0],
		);
		expect(
			boardRemark(end(contract("2H", "N", "XX"), 8, 22), first)?.text,
		).toBe(LINES.doubled[0]);
	});

	it("lets a bot dummy praise a person who made the contract", () => {
		const seats = { bots: ["N"] as Seat[], people: ["S", "E", "W"] as Seat[] };
		expect(boardRemark(end(contract("4H", "S"), 10, 25, seats), first)).toEqual(
			{ seat: "N", text: LINES.wdp[0] },
		);
		const lines = new Set<string>();
		for (let step = 0; step < 50; step++) {
			const random = () => step / 50;
			const said = boardRemark(end(contract("4H", "S"), 12, 25, seats), {
				random,
			});
			if (said) lines.add(said.text);
		}
		expect(lines).toContain("VWDP 🌟");
	});

	it("lets a bot dummy comfort a person who went down", () => {
		const seats = { bots: ["N"] as Seat[], people: ["S", "E", "W"] as Seat[] };
		expect(boardRemark(end(contract("4H", "S"), 9, 25, seats), first)).toEqual({
			seat: "N",
			text: LINES.blp[0],
		});
	});

	it("lets a bot defender praise the defence of a person partner", () => {
		const seats = { bots: ["E"] as Seat[], people: ["N", "S", "W"] as Seat[] };
		expect(boardRemark(end(contract("4H", "S"), 9, 25, seats), first)).toEqual({
			seat: "E",
			text: LINES.gdp[0],
		});
		const robots = { bots: ["E", "W"] as Seat[], people: ["N", "S"] as Seat[] };
		expect(
			boardRemark(end(contract("4H", "S"), 9, 25, robots), first)?.text,
		).toBe(LINES.gg[0]);
	});

	it("admits a heavy defeat of a bot declarer", () => {
		expect(boardRemark(end(contract("2H", "N"), 5, 22), first)).toEqual({
			seat: "N",
			text: LINES.oops[0],
		});
	});

	it("says GG for the side that scored when nothing else applies, at a low chance", () => {
		const seats = { bots: ["N"] as Seat[], people: ["S", "E", "W"] as Seat[] };
		const board = end(contract("2H", "N"), 8, 23, seats);
		expect(boardRemark(board, first)).toEqual({ seat: "N", text: LINES.gg[0] });
		expect(boardRemark(board, { random: () => 0.5 })).toBeUndefined();
		const losers = { bots: ["E"] as Seat[], people: ["N", "S", "W"] as Seat[] };
		expect(
			boardRemark(end(contract("2H", "N"), 8, 23, losers), first),
		).toBeUndefined();
	});

	it("takes the first scenario that applies and stays silent when its chance fails", () => {
		const seats = { bots: ["N"] as Seat[], people: ["S", "E", "W"] as Seat[] };
		expect(
			boardRemark(end(contract("4H", "S"), 10, 25, seats), {
				random: () => 0.7,
			}),
		).toBeUndefined();
	});

	it("comments a passed-out board half of the time", () => {
		expect(boardRemark(end(null, 0, 20), first)?.text).toBe(LINES.passed[0]);
		expect(
			boardRemark(end(null, 0, 20), { random: () => 0.5 }),
		).toBeUndefined();
	});

	it("never speaks for a seat that is not a pure bot seat", () => {
		let seed = 7;
		const random = () => {
			seed = (seed * 16807) % 2147483647;
			return (seed - 1) / 2147483646;
		};
		for (let trial = 0; trial < 2000; trial++) {
			const bots = SEATS.filter(() => random() < 0.5);
			const people = SEATS.filter((seat) => !bots.includes(seat));
			const level = 1 + Math.floor(random() * 7);
			const strain = ["C", "D", "H", "S", "NT"][Math.floor(random() * 5)];
			const declarer = SEATS[Math.floor(random() * 4)] as Seat;
			const played =
				random() < 0.1
					? null
					: contract(`${level}${strain}`, declarer, random() < 0.2 ? "X" : "");
			const said = boardRemark(
				end(played, Math.floor(random() * 14), Math.floor(random() * 41), {
					bots,
					people,
				}),
				{ random },
			);
			if (said) expect(bots).toContain(said.seat);
		}
	});

	it("does not repeat the previous line when another one is possible", () => {
		const board = end(contract("3NT", "N"), 9, 22);
		expect(
			boardRemark(board, { random: () => 0, last: LINES.brag[0] })?.text,
		).toBe(LINES.brag[1]);
	});
});

describe("leadRemark", () => {
	const bots = new Set<Seat>(["E", "W"]);

	it("asks for a screenshot when a side takes the lead after five boards", () => {
		expect(
			leadRemark({ ns: 0, ew: 0 }, { ns: 0, ew: 50 }, 5, bots, first),
		).toEqual({ seat: "E", text: LINES.screenshot[0] });
		expect(
			leadRemark({ ns: 400, ew: 0 }, { ns: 400, ew: 620 }, 6, bots, first),
		).toEqual({ seat: "E", text: LINES.screenshot[0] });
	});

	it("lets any bot ask when the new leader has no bot", () => {
		expect(
			leadRemark({ ns: 0, ew: 50 }, { ns: 600, ew: 50 }, 7, bots, first)?.seat,
		).toBe("E");
	});

	it("stays silent before five boards, for the same leader and for a tie", () => {
		expect(
			leadRemark({ ns: 0, ew: 0 }, { ns: 0, ew: 50 }, 4, bots, first),
		).toBeUndefined();
		expect(
			leadRemark({ ns: 0, ew: 50 }, { ns: 0, ew: 500 }, 6, bots, first),
		).toBeUndefined();
		expect(
			leadRemark({ ns: 0, ew: 50 }, { ns: 50, ew: 50 }, 6, bots, first),
		).toBeUndefined();
		expect(
			leadRemark({ ns: 0, ew: 0 }, { ns: 0, ew: 50 }, 5, new Set(), first),
		).toBeUndefined();
	});
});

describe("greeting and sleepy", () => {
	it("greets from a bot seat only", () => {
		expect(greeting(new Set<Seat>(["W"]), first)).toEqual({
			seat: "W",
			text: LINES.greeting[0],
		});
		expect(greeting(new Set(), first)).toBeUndefined();
	});

	it("lets an opponent bot of the slow player yawn, else any bot", () => {
		expect(sleepy("S", new Set<Seat>(["N", "W"]), first)?.seat).toBe("W");
		expect(sleepy("S", new Set<Seat>(["N"]), first)).toEqual({
			seat: "N",
			text: LINES.sleepy[0],
		});
		expect(sleepy("S", new Set(), first)).toBeUndefined();
	});
});

it("keeps every line a valid message without joined emoji", () => {
	for (const lines of Object.values(LINES))
		for (const line of lines) {
			expect(checkMessageText(line)).toEqual({ ok: true, text: line });
			expect(line).not.toContain("‍");
		}
});
