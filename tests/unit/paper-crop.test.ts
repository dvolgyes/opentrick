import { describe, expect, it } from "vitest";
import { DECK } from "../../src/bridge/cards";
import { paperCrop } from "../../src/ui/paper-crop";

describe("paper crop", () => {
	it("gives every card a crop inside the tile", () => {
		for (const card of DECK) {
			const { x, y } = paperCrop(card);
			expect(x).toBeGreaterThanOrEqual(0);
			expect(x).toBeLessThan(1);
			expect(y).toBeGreaterThanOrEqual(0);
			expect(y).toBeLessThan(1);
		}
	});

	it("gives the same card the same crop", () => {
		expect(paperCrop("HT")).toEqual(paperCrop("HT"));
	});

	it("keeps the crops of any two cards at least an eighth of the tile apart", () => {
		const crops = DECK.map(paperCrop);
		const wrap = (delta: number) => Math.min(delta, 1 - delta);
		let nearest = Number.POSITIVE_INFINITY;
		for (const [index, a] of crops.entries())
			for (const b of crops.slice(index + 1))
				nearest = Math.min(
					nearest,
					Math.hypot(wrap(Math.abs(a.x - b.x)), wrap(Math.abs(a.y - b.y))),
				);
		expect(nearest).toBeGreaterThanOrEqual(1 / 8);
	});
});
