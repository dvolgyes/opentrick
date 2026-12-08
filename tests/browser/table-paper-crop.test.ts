import { afterEach, describe, expect, it, vi } from "vitest";
import "../../src/ui/style.css";
import {
	playView,
	renderView,
	sideHandView,
} from "./table-mobile-play-fixtures";

/** A mouse and full motion, whatever pointer or motion state an earlier test file left in the shared browser. */
function animate(): void {
	const native = window.matchMedia.bind(window);
	const fixed = new Map([
		["(any-pointer: fine)", true],
		["(prefers-reduced-motion: reduce)", false],
	]);
	vi.spyOn(window, "matchMedia").mockImplementation((query) => {
		const matches = fixed.get(query);
		return matches === undefined
			? native(query)
			: ({ matches } as MediaQueryList);
	});
}

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
	document.body.replaceChildren();
});

describe("paper grain", () => {
	it("shows each card face its own crop of the paper, the same crop wherever the card lies", () => {
		const { root } = renderView(sideHandView(), "desktop");
		const faces = [
			...root.querySelectorAll<HTMLElement>(".card[data-suit]"),
		].map((node) => ({
			card: node.dataset.card,
			face: node.querySelector<HTMLElement>(".face"),
		}));
		const played = [
			...root.querySelectorAll<HTMLElement>(".played[data-suit]"),
		].map((node) => ({ card: node.dataset.card, face: node }));
		const crops = new Map<string, Set<string>>();
		for (const { card, face } of [...faces, ...played]) {
			if (!card || !face) throw new Error("a card face is missing");
			const position = getComputedStyle(face).backgroundPosition;
			crops.set(card, (crops.get(card) ?? new Set()).add(position));
		}
		expect(played.length).toBeGreaterThan(0);
		expect(crops.size).toBeGreaterThan(10);
		for (const positions of crops.values()) expect(positions.size).toBe(1);
		const positions = [...crops.values()].flatMap((set) => [...set]);
		expect(new Set(positions).size).toBe(crops.size);
	});

	it("gives no two card faces any of the same paper", () => {
		const { root } = renderView(sideHandView(), "desktop");
		const faces = new Map<string, HTMLElement>();
		for (const node of root.querySelectorAll<HTMLElement>(".card[data-suit]")) {
			const face = node.querySelector<HTMLElement>(".face");
			if (node.dataset.card && face) faces.set(node.dataset.card, face);
		}
		const crops = [...faces.entries()].map(([card, face]) => {
			const style = getComputedStyle(face);
			const [x = 0, y = 0] = style.backgroundPosition
				.split(" ")
				.map((part) => -Number.parseFloat(part));
			return {
				card,
				x,
				y,
				w: face.offsetWidth,
				h: face.offsetHeight,
				tile: Number.parseFloat(style.backgroundSize),
			};
		});
		expect(crops.length).toBeGreaterThan(10);
		const gap = (a: number, b: number, tile: number) => {
			const delta = Math.abs(a - b) % tile;
			return Math.min(delta, tile - delta);
		};
		for (const [index, a] of crops.entries())
			for (const b of crops.slice(index + 1)) {
				const apart =
					gap(a.x, b.x, a.tile) >= Math.max(a.w, b.w) ||
					gap(a.y, b.y, a.tile) >= Math.max(a.h, b.h);
				expect(apart, JSON.stringify([a, b])).toBe(true);
			}
	});

	it("keeps the same paper on a card in flight and after it lands on a scaled table", () => {
		vi.useFakeTimers();
		animate();
		const base = { ...playView(), trick: undefined };
		const { root, section } = renderView(base, "desktop");
		root.style.transformOrigin = "0 0";
		root.style.transform = "scale(0.5)";
		section.render({
			...base,
			at: base.at + 1,
			trick: {
				finished: false,
				cards: [
					{
						seat: "N",
						position: "bottom",
						card: "SA",
						text: "♠A",
						rank: "A",
						symbol: "♠",
					},
				],
			},
		});
		const flying = document.querySelector<HTMLElement>(".card-flight .played");
		const landed = root.querySelector<HTMLElement>(".trick .played");
		if (!flying || !landed) throw new Error("the flight did not start");
		expectHalfPaper(paper(flying), paper(landed));
		section.dispose();
	});

	it("keeps the same paper on the cards of a trick while they are collected from a scaled table", () => {
		vi.useFakeTimers();
		animate();
		const base = playView();
		const { root, section } = renderView(base, "desktop");
		root.style.transformOrigin = "0 0";
		root.style.transform = "scale(0.5)";
		const played = base.trick?.cards[0];
		if (!played) throw new Error("the trick fixture has no card");
		const trick = {
			cards: [
				{ ...played, seat: "E", position: "left" },
				{ ...played, seat: "S", position: "top", card: "S2", text: "♠2" },
				{ ...played, seat: "W", position: "right", card: "S3", text: "♠3" },
				{ ...played, seat: "N", position: "bottom", card: "S4", text: "♠4" },
			],
			finished: true,
		} as const;
		section.render({ ...base, at: 7, trick: { ...trick, finished: false } });
		const landed = new Map(
			[...root.querySelectorAll<HTMLElement>(".trick .played")].map((node) => [
				node.dataset.card,
				paper(node),
			]),
		);
		section.render({
			...base,
			at: 8,
			trick,
			completedTrick: {
				...trick,
				index: 1,
				winner: "N",
				winnerPosition: "bottom",
				winnerName: "",
			},
		});
		const collected = [
			...document.querySelectorAll<HTMLElement>(
				".trick-collection-overlay .played",
			),
		];
		expect(collected).toHaveLength(4);
		for (const card of collected) {
			const original = landed.get(card.dataset.card);
			if (!original)
				throw new Error(`${card.dataset.card} was not on the table`);
			expectHalfPaper(paper(card), original);
		}
		section.dispose();
	});
});

/** The paper tile size and crop, in CSS pixels. */
function paper(node: HTMLElement): number[] {
	const style = getComputedStyle(node);
	return [style.backgroundSize, style.backgroundPosition]
		.join(" ")
		.split(" ")
		.map(Number.parseFloat);
}

/** A copy outside a table scaled by one half shows the paper of the card on the table at the same screen size. */
function expectHalfPaper(copy: number[], original: number[]): void {
	for (const [index, value] of copy.entries())
		expect(value).toBeCloseTo((original[index] ?? Number.NaN) / 2, 1);
}
