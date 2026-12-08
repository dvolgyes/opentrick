import type { Contract } from "../bridge/rules";
import { SEATS, type Seat } from "../protocol";

/**
 * Table talk of host bots, chosen from public facts only: the clock, the score, and a finished board, whose four
 * hands the board history then shows to everyone. A bot never answers a message. The lines stay in English, as most
 * game slang does.
 */

export const LINES = {
	greeting: ["GLHF", "GL all 🍀", "🍀", "Good luck! 🃏"],
	sleepy: ["😴💤", "💤", "Zzz…", "Tick tock ⏰", "⏳"],
	brag: [
		"The player matters more than the points…",
		"Points are overrated. 💅",
		"Who needs high cards? 😏",
		"It's not the cards, it's how you play them. 🃏",
		"🧠",
	],
	cowards: [
		"Cowards. You had the points, you should have played.",
		"You had the points… 🐔",
		"🐔",
		"Bok bok bok 🐔",
	],
	easy: ["2EZ", "Too easy 😎", "😎", "EZ 🥱"],
	slam: ["Slam! 🎉", "🎉"],
	grand: ["Grand slam! 🏆", "🏆"],
	doubled: ["Thanks for the double. 😇", "💥", "Double trouble 😈"],
	wdp: ["WDP", "WDP 👏", "👏", "Nicely played!"],
	vwdp: ["VWDP 🌟"],
	blp: ["BLP", "Unlucky 🍀", "🫂", "Next one is ours. 💪"],
	gdp: ["GDP", "Nice defence 🛡️", "🛡️", "WPP 🤝"],
	oops: ["Oops 🙈", "🙈", "That went well… 🫠", "My bad."],
	gg: ["GG!", "GG WP", "GG 🤝", "🤝"],
	passed: ["🤐", "Next!", "Nothing to see here. 👀"],
	screenshot: ["Screenshot!", "Screenshot! 📸", "📸", "Framing this one. 🖼️"],
} as const satisfies Record<string, readonly string[]>;

/** A finished board as everyone at the table can see it. */
export interface BoardEnd {
	readonly contract: Contract | null;
	readonly tricks: number;
	readonly scoreNS: number;
	readonly hcp: Readonly<Record<Seat, number>>;
	/** Seats that a host bot plays on its own; only these speak. */
	readonly bots: ReadonlySet<Seat>;
	/** Seats that a person holds, also while a bot plays for them. */
	readonly people: ReadonlySet<Seat>;
}

export interface Remark {
	readonly seat: Seat;
	readonly text: string;
}

/** The randomness of a remark, and the last line said, which is not said again when another one fits. */
export interface Voice {
	readonly random: () => number;
	readonly last?: string;
}

export interface Score {
	readonly ns: number;
	readonly ew: number;
}

function around(seat: Seat, steps: number): Seat {
	return SEATS[(SEATS.indexOf(seat) + steps) % SEATS.length] as Seat;
}

function only(bots: ReadonlySet<Seat>, seats: readonly Seat[]): Seat[] {
	return seats.filter((seat) => bots.has(seat));
}

function say(
	seats: readonly Seat[],
	lines: readonly string[],
	voice: Voice,
	chance = 1,
): Remark | undefined {
	if (seats.length === 0 || voice.random() >= chance) return undefined;
	const seat = seats[Math.floor(voice.random() * seats.length)] as Seat;
	const fresh =
		lines.length > 1 ? lines.filter((line) => line !== voice.last) : lines;
	const text = fresh[Math.floor(voice.random() * fresh.length)] as string;
	return { seat, text };
}

/** The combined high-card points that a side usually holds for the contract. */
export function need({ level, strain }: Contract): number {
	if (level >= 6) return level === 7 ? 37 : 33;
	if (level === 5) return 28;
	if (level === 4) return strain === "C" || strain === "D" ? 26 : 25;
	if (level === 3) return strain === "NT" ? 25 : 23;
	return level === 2 ? 22 : 20;
}

function isGame({ level, strain }: Contract): boolean {
	if (strain === "NT") return level >= 3;
	return level >= (strain === "H" || strain === "S" ? 4 : 5);
}

interface Row {
	readonly when: boolean;
	readonly who: readonly Seat[];
	readonly lines: readonly string[];
	readonly chance: number;
}

/**
 * At most one remark on a finished board: the first scenario that applies and has a bot to say it decides, and it
 * may then stay silent by chance.
 */
export function boardRemark(end: BoardEnd, voice: Voice): Remark | undefined {
	const { contract, bots, people, hcp } = end;
	if (contract === null)
		return say(only(bots, SEATS), LINES.passed, voice, 0.5);
	const { declarer } = contract;
	const dummy = around(declarer, 2);
	const defenders = [around(declarer, 1), around(declarer, 3)];
	const side = hcp[declarer] + hcp[dummy];
	const against = defenders.reduce((sum, seat) => sum + hcp[seat], 0);
	const over = end.tricks - contract.level - 6;
	const made = over >= 0;
	const game = isGame(contract);
	const target = need(contract);
	const robot = only(bots, [declarer]);
	const rows: readonly Row[] = [
		{
			when: made && game && side <= target - 3,
			who: robot,
			lines: LINES.brag,
			chance: 1,
		},
		{
			when: !made && game && against > side,
			who: robot,
			lines: LINES.cowards,
			chance: 1,
		},
		{
			when: made && side >= target + 5,
			who: robot,
			lines: LINES.easy,
			chance: 1,
		},
		{
			when: made && contract.level >= 6,
			who: robot.length > 0 ? robot : only(bots, [dummy]),
			lines: contract.level === 7 ? LINES.grand : LINES.slam,
			chance: 1,
		},
		{
			when: made && contract.doubling !== "",
			who: robot,
			lines: LINES.doubled,
			chance: 1,
		},
		{
			when: made && people.has(declarer),
			who: only(bots, [dummy]),
			lines: over >= 2 ? [...LINES.vwdp, ...LINES.wdp] : LINES.wdp,
			chance: 0.6,
		},
		{
			when: !made && people.has(declarer),
			who: only(bots, [dummy]),
			lines: LINES.blp,
			chance: 0.6,
		},
		{
			when: !made,
			who: defenders.filter(
				(seat) => bots.has(seat) && people.has(around(seat, 2)),
			),
			lines: LINES.gdp,
			chance: 0.6,
		},
		{ when: over <= -3, who: robot, lines: LINES.oops, chance: 0.8 },
		{
			when: end.scoreNS !== 0,
			who: only(bots, end.scoreNS > 0 ? ["N", "S"] : ["E", "W"]),
			lines: LINES.gg,
			chance: 0.25,
		},
	];
	const row = rows.find(({ when, who }) => when && who.length > 0);
	return row && say(row.who, row.lines, voice, row.chance);
}

function leader({ ns, ew }: Score): "NS" | "EW" | undefined {
	if (ns === ew) return undefined;
	return ns > ew ? "NS" : "EW";
}

/** "Screenshot!" when a side moves ahead in the total score after at least five boards; a bot of that side says it. */
export function leadRemark(
	before: Score,
	after: Score,
	boards: number,
	bots: ReadonlySet<Seat>,
	voice: Voice,
): Remark | undefined {
	const now = leader(after);
	if (boards < 5 || now === undefined || now === leader(before))
		return undefined;
	const own = only(bots, now === "NS" ? ["N", "S"] : ["E", "W"]);
	return say(own.length > 0 ? own : only(bots, SEATS), LINES.screenshot, voice);
}

/** One greeting before the first call of a game. */
export function greeting(
	bots: ReadonlySet<Seat>,
	voice: Voice,
): Remark | undefined {
	return say(only(bots, SEATS), LINES.greeting, voice);
}

/** A yawn at a slow player, from a bot opponent when there is one. */
export function sleepy(
	slow: Seat,
	bots: ReadonlySet<Seat>,
	voice: Voice,
): Remark | undefined {
	const opponents = only(bots, [around(slow, 1), around(slow, 3)]);
	return say(
		opponents.length > 0 ? opponents : only(bots, SEATS),
		LINES.sleepy,
		voice,
	);
}
