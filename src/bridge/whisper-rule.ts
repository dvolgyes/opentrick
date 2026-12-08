import { SEATS, type Seat } from "../protocol";
import type { BoardStatus } from "./engine";

/**
 * What the players hide from each other now: nothing while no deal is in progress, every hand during the
 * auction, and in the play every hand but dummy's from the opening lead.
 */
export type Secrets =
	| "none"
	| "auction"
	| { readonly dummy: Seat; readonly faceUp: boolean };

export function secrets(status: BoardStatus | undefined): Secrets {
	if (status === undefined || status.phase === "complete") return "none";
	if (status.phase === "auction") return "auction";
	return {
		dummy: status.dummy,
		faceUp: status.tricks.length > 0 || status.current.cards.length > 0,
	};
}

function partners(a: Seat, b: Seat): boolean {
	return SEATS.indexOf(a) % 2 === SEATS.indexOf(b) % 2;
}

/**
 * A private message could carry what a partner must not know. Opponents may always whisper. Two players of one
 * side may whisper only when neither hides cards from the table: outside a deal, or when one of them is dummy
 * with the cards face up.
 */
export function mayWhisper(secrets: Secrets, from: Seat, to: Seat): boolean {
	if (from === to) return false;
	if (secrets === "none" || !partners(from, to)) return true;
	if (secrets === "auction") return false;
	return secrets.faceUp && (from === secrets.dummy || to === secrets.dummy);
}
