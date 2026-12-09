import type { Page } from "@playwright/test";
import {
	type Card,
	DECK,
	type Deal,
	RANKS,
	SUITS,
} from "../../src/bridge/cards";
import { SEATS, type Seat } from "../../src/protocol";

/**
 * A deal from one text per seat. A text names the spades, hearts, diamonds and clubs of the hand, with a dot
 * between the suits: "AKQ.JT9.876.5432".
 */
export function dealOf(hands: Readonly<Record<Seat, string>>): Deal {
	const deal = Object.fromEntries(
		SEATS.map((seat) => {
			const suits = hands[seat].split(".");
			if (suits.length !== SUITS.length)
				throw new Error(`${seat} must name four suits: ${hands[seat]}`);
			return [
				seat,
				SUITS.flatMap((suit, index) =>
					[...(suits[index] ?? "")].map((rank): Card => {
						if (!(RANKS as readonly string[]).includes(rank))
							throw new Error(`${seat} has an unknown rank: ${rank}`);
						return `${suit}${rank}` as Card;
					}),
				),
			];
		}),
	) as Record<Seat, Card[]>;
	const cards = SEATS.flatMap((seat) => deal[seat]);
	if (
		SEATS.some((seat) => deal[seat].length !== 13) ||
		new Set(cards).size !== DECK.length
	)
		throw new Error("a deal gives 13 cards to each seat and each card once");
	return deal;
}

/** The draws with which the shuffle of the deck (src/bridge/deal.ts) gives `deal`. */
export function shuffleDraws(deal: Deal): number[] {
	const target = SEATS.flatMap((seat) => deal[seat]);
	const deck = [...DECK];
	const draws: number[] = [];
	for (let last = deck.length - 1; last > 0; last--) {
		const at = deck.indexOf(target[last] as Card);
		draws.push(at);
		[deck[last], deck[at]] = [deck[at] as Card, deck[last] as Card];
	}
	return draws;
}

/**
 * The first board that `page` deals is `deal`. The page draws single 32-bit random values only for the shuffle
 * (src/bridge/deal.ts), so the first of these values come from the deal, and the later ones are random again.
 */
export async function fixDeal(page: Page, deal: Deal): Promise<void> {
	await page.addInitScript((draws) => {
		type Fill = (array: unknown) => unknown;
		const random = crypto.getRandomValues.bind(crypto) as Fill;
		(crypto as { getRandomValues: Fill }).getRandomValues = (array) => {
			const draw =
				array instanceof Uint32Array && array.length === 1
					? draws.shift()
					: undefined;
			if (draw === undefined) return random(array);
			(array as Uint32Array)[0] = draw;
			return array;
		};
	}, shuffleDraws(deal));
}
