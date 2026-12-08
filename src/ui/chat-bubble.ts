import type { Translate } from "../i18n";
import type { Seat } from "../protocol";
import type { ChatLine, Said } from "./chat-model";
import { el } from "./dom";

export interface AnnouncerOptions {
	/** How long a message stays, read for each message so a changed setting applies at once. */
	readonly durationMs: () => number;
	/** The sender as the table names the seat. */
	readonly label: (seat: Seat) => string;
	/** Shows `said` on the tile of that seat, or clears the tile. */
	readonly tile: (seat: Seat, said: Said | undefined) => void;
}

export interface Announcer {
	/** The phone bubble: one slot above the game, never a target of touches. */
	readonly bubble: HTMLElement;
	/** Shows messages that just arrived, oldest first. */
	announce(lines: readonly ChatLine[]): void;
	dispose(): void;
}

/**
 * Shows arriving messages for a short time: each on its sender's tile, and the newest in the phone bubble. The
 * bubble also leaves at the first touch or key press, and its listener only observes the gesture, so the gesture
 * still reaches the game. Both views are duplicates of the conversation and hidden from assistive technology.
 */
export function announcer(
	t: Translate,
	win: Window,
	options: AnnouncerOptions,
): Announcer {
	const from = el("span", { className: "chat-bubble-from" });
	const audience = el("span", { className: "chat-bubble-audience" });
	const more = el("span", { className: "chat-bubble-more" });
	const text = el("span", {
		className: "chat-bubble-text",
		attrs: { dir: "auto" },
	});
	const bubble = el(
		"div",
		{
			className: "chat-bubble",
			attrs: {
				"aria-hidden": "true",
				"data-testid": "chat-bubble",
				"data-shown": "false",
			},
		},
		el("span", { className: "chat-bubble-head" }, from, audience, more),
		text,
	);
	const tiles = new Map<Seat, number>();
	let timer: number | undefined;
	let waiting = 0;

	function hide(): void {
		if (timer !== undefined) win.clearTimeout(timer);
		timer = undefined;
		waiting = 0;
		bubble.dataset.shown = "false";
	}

	function clearTile(seat: Seat): void {
		win.clearTimeout(tiles.get(seat));
		tiles.delete(seat);
		options.tile(seat, undefined);
	}

	function announce(lines: readonly ChatLine[]): void {
		const last = lines.at(-1);
		if (last === undefined) return;
		const duration = options.durationMs();
		let latest: Said | undefined;
		for (const line of lines) {
			latest = {
				from: line.from,
				label: options.label(line.from),
				text: line.text,
				whisper: line.to !== null,
			};
			win.clearTimeout(tiles.get(line.from));
			options.tile(line.from, latest);
			tiles.set(
				line.from,
				win.setTimeout(() => clearTile(line.from), duration),
			);
		}
		if (latest === undefined) return;
		waiting += lines.length - (timer === undefined ? 1 : 0);
		if (timer !== undefined) win.clearTimeout(timer);
		timer = win.setTimeout(hide, duration);
		from.textContent = latest.label;
		audience.textContent = latest.whisper
			? t("Whisper to you")
			: t("to the table");
		more.textContent = waiting > 0 ? `+${waiting}` : "";
		text.textContent = latest.text;
		bubble.dataset.audience = latest.whisper ? "whisper" : "room";
		bubble.dataset.shown = "true";
	}

	const gesture = { capture: true, passive: true };
	win.document.addEventListener("pointerdown", hide, gesture);
	win.document.addEventListener("keydown", hide, gesture);

	return {
		bubble,
		announce,
		dispose() {
			win.document.removeEventListener("pointerdown", hide, gesture);
			win.document.removeEventListener("keydown", hide, gesture);
			hide();
			for (const seat of [...tiles.keys()]) clearTile(seat);
		},
	};
}
