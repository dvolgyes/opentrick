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
});
