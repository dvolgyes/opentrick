import { type Card, DECK } from "../bridge/cards";

const STRIDE = 22;

/**
 * Where the face of a card starts in the paper tile, as fractions of the tile side. The deck lies on a lattice that
 * keeps any two cards about a seventh of the tile apart, so no two faces show the same grain.
 */
export function paperCrop(card: Card): { x: number; y: number } {
	const index = DECK.indexOf(card);
	return {
		x: index / DECK.length,
		y: ((index * STRIDE) % DECK.length) / DECK.length,
	};
}

/** Gives the card node its crop of the paper tile, which its face inherits. */
export function cropPaper<T extends HTMLElement>(node: T, card: Card): T {
	const { x, y } = paperCrop(card);
	node.style.setProperty("--paper-x", String(x));
	node.style.setProperty("--paper-y", String(y));
	return node;
}
