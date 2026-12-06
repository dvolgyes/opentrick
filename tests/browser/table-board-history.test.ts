import { afterEach, describe, expect, it } from "vitest";
import "../../src/ui/style.css";
import type { HistoryBoard } from "../../src/ui/board-history";
import { playView, renderView } from "./table-mobile-play-fixtures";

afterEach(() => document.body.replaceChildren());

const PLAYERS: HistoryBoard["players"] = [
	{ seat: "N", name: "Anna", bot: false },
	{ seat: "E", name: "Bea", bot: true },
	{ seat: "S", name: "A rather long player name for the line", bot: false },
	{ seat: "W", name: "Dan", bot: false },
];

const MADE: HistoryBoard = {
	number: 2,
	result: {
		number: 2,
		contract: { level: 4, strain: "H", declarer: "S", doubling: "" },
		declarerTricks: 11,
		scoreNS: 650,
	},
	claimed: true,
	dealer: "E",
	calls: ["P", "1H", "X", "XX", "P", "4H", "P", "P", "P"],
	players: PLAYERS,
	hands: (["N", "E", "S", "W"] as const).map((seat) => ({
		seat,
		suits: [
			{ suit: "S", cards: seat === "N" ? ["SA", "SK", "ST"] : [] },
			{ suit: "H", cards: ["H2"] },
			{ suit: "D", cards: [] },
			{ suit: "C", cards: [] },
		],
	})),
	tricks: [
		{
			cards: [
				{ seat: "W", card: "SQ" },
				{ seat: "N", card: "SA" },
				{ seat: "E", card: "S2" },
				{ seat: "S", card: "S3" },
			],
			winner: "N",
		},
		{ cards: [{ seat: "N", card: "SK" }], winner: undefined },
	],
};

const PASSED: HistoryBoard = {
	number: 1,
	result: { number: 1, contract: null, declarerTricks: 0, scoreNS: 0 },
	claimed: false,
	dealer: "N",
	calls: ["P", "P", "P", "P"],
	players: PLAYERS,
	hands: [],
	tricks: [],
};

function summaries(dialog: HTMLElement): HTMLElement[] {
	return [
		...dialog.querySelectorAll<HTMLElement>(
			"[data-testid=board-history-summary]",
		),
	];
}

describe("board history", () => {
	it("opens one line for each finished board, newest first, and expands a board to its hands and play", () => {
		let rows: readonly HistoryBoard[] = [MADE, PASSED];
		const { root, section } = renderView(
			playView(),
			"desktop",
			undefined,
			undefined,
			{
				history: () => rows,
			},
		);
		const dialog = root.querySelector<HTMLDialogElement>(
			"[data-testid=board-history-dialog]",
		);
		const open = section.sidebar.querySelector<HTMLButtonElement>(
			"[data-testid=board-history-open]",
		);
		if (!dialog || !open) throw new Error("the History dialog is missing");
		expect(dialog.open).toBe(false);
		open.click();
		expect(dialog.open).toBe(true);

		const lines = summaries(dialog);
		expect(lines.map((line) => line.textContent)).toEqual([
			expect.stringMatching(
				/^Round 24♥ S \+1 \(Claimed\)N-S \+650N Anna · E Bea 🤖 · S A rather/,
			),
			expect.stringMatching(/^Round 1Passed out/),
		]);
		for (const line of lines) {
			const height = line.getBoundingClientRect().height;
			const lineHeight = Number.parseFloat(getComputedStyle(line).lineHeight);
			expect(height).toBeLessThan(lineHeight * 1.6 + 12);
		}

		const [first] = lines;
		const detail = first?.parentElement?.querySelector<HTMLElement>(
			".board-history-detail",
		);
		if (!first || !detail) throw new Error("the board detail is missing");
		expect(detail.checkVisibility()).toBe(false);
		first.click();
		expect(detail.checkVisibility()).toBe(true);
		expect(
			detail.querySelector("[data-seat=N]")?.textContent?.replaceAll(" ", ""),
		).toBe("N♠AK10♥2♦—♣—");
		const auction = detail.querySelector<HTMLTableElement>(
			"[data-testid=board-history-auction]",
		);
		if (!auction) throw new Error("the auction is missing");
		expect(
			[...auction.querySelectorAll("th")].map((cell) => cell.textContent),
		).toEqual([
			"Anna (N)",
			"Bea (E)",
			"A rather long player name for the line (S)",
			"Dan (W)",
		]);
		expect(
			[...auction.rows]
				.slice(1)
				.map((line) => [...line.cells].map((cell) => cell.textContent)),
		).toEqual([
			["—", "Pass", "1♥", "Double"],
			["Redouble", "Pass", "4♥", "Pass"],
			["Pass", "Pass"],
		]);
		const tricks = [...detail.querySelectorAll(".board-history-tricks > li")];
		expect(tricks.map((trick) => trick.textContent)).toEqual([
			"W ♠Q N ♠A E ♠2 S ♠3",
			"N ♠K",
		]);
		const winner = tricks[0]?.querySelector<HTMLElement>(".trick-winner");
		if (!winner) throw new Error("the trick has no winner");
		expect(winner.textContent).toBe("N ♠A");
		expect(getComputedStyle(winner).textDecorationLine).toBe("underline");
		expect(tricks[1]?.querySelector(".trick-winner")).toBeNull();

		rows = [{ ...MADE, number: 3 }, MADE, PASSED];
		section.render(playView());
		expect(summaries(dialog)).toHaveLength(2);
		section.render({ ...playView(), board: 4 });
		expect(summaries(dialog)).toHaveLength(3);
		expect(
			dialog.querySelector<HTMLDetailsElement>("details[data-board='2']")?.open,
		).toBe(true);

		dialog
			.querySelector<HTMLButtonElement>("[data-testid=board-history-close]")
			?.click();
		expect(dialog.open).toBe(false);
	});

	for (const form of ["desktop", "compact"] as const)
		it(`draws the text of a board at the size of its card notation on the ${form} layout`, () => {
			document.documentElement.dataset.suitFontSize = "XXL";
			try {
				const { root } = renderView(playView(), form, undefined, undefined, {
					history: () => [MADE],
				});
				root
					.querySelector<HTMLButtonElement>("[data-testid=board-history-open]")
					?.click();
				const board = root.querySelector<HTMLDetailsElement>(
					"details[data-board='2']",
				);
				if (!board) throw new Error("the board is missing");
				board.open = true;
				expect(
					board
						.querySelector("[data-testid=board-history-auction]")
						?.checkVisibility(),
				).toBe(true);
				const parts = board.querySelectorAll(
					".board-history-contract, .board-history-hands li, [data-testid=board-history-auction] td, .board-history-tricks li, .card-notation, .bid-mark, .call-pass, .call-double, .call-redouble",
				);
				expect(parts.length).toBeGreaterThan(20);
				const sizes = new Set(
					[...parts].map((part) => getComputedStyle(part).fontSize),
				);
				expect([...sizes]).toHaveLength(1);
			} finally {
				delete document.documentElement.dataset.suitFontSize;
			}
		});

	it("says that no board is finished yet", () => {
		const { root } = renderView(playView(), "compact");
		const open = root.querySelector<HTMLButtonElement>(
			"[data-testid=mobile-round-status] [data-testid=board-history-open]",
		);
		if (!open) throw new Error("the phone History button is missing");
		open.click();
		expect(
			root.querySelector("[data-testid=board-history-list]")?.textContent,
		).toBe("No finished boards yet");
	});
});
