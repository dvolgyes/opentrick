import { afterEach, describe, expect, it } from "vitest";
import "../../src/ui/style.css";
import { renderView, sideHandView } from "./table-mobile-play-fixtures";

afterEach(() => document.body.replaceChildren());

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
});
