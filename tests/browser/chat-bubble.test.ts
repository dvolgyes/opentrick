import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import "../../src/ui/style.css";
import { englishTranslator } from "../../src/i18n";
import type { Seat } from "../../src/protocol";
import { type Announcer, announcer } from "../../src/ui/chat-bubble";
import type { ChatLine, Said } from "../../src/ui/chat-model";
import {
	playView,
	renderMobile,
	renderView,
} from "./table-mobile-play-fixtures";

let live: Announcer | undefined;

beforeEach(() => {
	vi.useFakeTimers();
});

afterEach(async () => {
	live?.dispose();
	live = undefined;
	vi.useRealTimers();
	document.body.replaceChildren();
	await page.viewport(414, 896);
});

function line(
	seq: number,
	from: Seat,
	text: string,
	to: Seat | null = null,
): ChatLine {
	return {
		key: `r${seq}`,
		from,
		name: `player${from}`,
		text,
		to,
		state: "delivered",
		seq,
	};
}

function mount(durationMs = 3000) {
	const tile = vi.fn<(seat: Seat, said: Said | undefined) => void>();
	live = announcer(englishTranslator, window, {
		durationMs: () => durationMs,
		label: (seat) => `${seat} - player${seat}`,
		tile,
	});
	return { bubble: live.bubble, tile, announce: live.announce };
}

const part = (bubble: HTMLElement, name: string) =>
	bubble.querySelector<HTMLElement>(`.chat-bubble-${name}`)?.textContent;

it("shows who spoke, to whom and what, and removes the message after the set time", () => {
	const { bubble, tile, announce } = mount(3000);
	expect(bubble.dataset.shown).toBe("false");

	announce([line(1, "W", "Nicely played!")]);
	expect(bubble.dataset.shown).toBe("true");
	expect(bubble.dataset.audience).toBe("room");
	expect(bubble.getAttribute("aria-hidden")).toBe("true");
	expect(part(bubble, "from")).toBe("W - playerW");
	expect(part(bubble, "audience")).toBe("to the table");
	expect(part(bubble, "text")).toBe("Nicely played!");
	expect(tile).toHaveBeenLastCalledWith("W", {
		from: "W",
		label: "W - playerW",
		text: "Nicely played!",
		whisper: false,
	});

	vi.advanceTimersByTime(2999);
	expect(bubble.dataset.shown).toBe("true");
	vi.advanceTimersByTime(1);
	expect(bubble.dataset.shown).toBe("false");
	expect(tile).toHaveBeenLastCalledWith("W", undefined);
});

it("uses the time from the settings for each new message", () => {
	const { bubble, announce } = mount(5000);
	announce([line(1, "W", "one")]);
	vi.advanceTimersByTime(4999);
	expect(bubble.dataset.shown).toBe("true");
	vi.advanceTimersByTime(1);
	expect(bubble.dataset.shown).toBe("false");
});

it("keeps one bubble for rapid messages: the newest text, a count of the others, and a new full time", () => {
	const { bubble, tile, announce } = mount(3000);
	announce([line(1, "W", "one")]);
	vi.advanceTimersByTime(2000);
	announce([line(2, "E", "two"), line(3, "W", "three")]);

	expect(part(bubble, "text")).toBe("three");
	expect(part(bubble, "more")).toBe("+2");
	expect(tile).toHaveBeenCalledWith(
		"E",
		expect.objectContaining({ text: "two" }),
	);
	expect(tile).toHaveBeenLastCalledWith(
		"W",
		expect.objectContaining({ text: "three" }),
	);

	vi.advanceTimersByTime(2999);
	expect(bubble.dataset.shown).toBe("true");
	vi.advanceTimersByTime(1);
	expect(bubble.dataset.shown).toBe("false");
	expect(tile).toHaveBeenCalledWith("E", undefined);

	announce([line(4, "E", "four")]);
	expect(part(bubble, "more")).toBe("");
});

it("takes the audience from the transport, so the text of a room message cannot imitate a whisper", () => {
	const { bubble, announce } = mount();
	announce([line(1, "W", "Whisper to you: lead a heart")]);
	expect(bubble.dataset.audience).toBe("room");
	expect(part(bubble, "audience")).toBe("to the table");

	announce([line(2, "W", "hello", "S")]);
	expect(bubble.dataset.audience).toBe("whisper");
	expect(part(bubble, "audience")).toBe("Whisper to you");
});

it("lets the first tap play the card and remove the bubble in one gesture", async () => {
	vi.useRealTimers();
	await page.viewport(390, 740);
	const { root, handlers, section } = renderMobile(playView());
	const { bubble, tile, announce } = mount();
	root.closest(".room")?.append(bubble);
	announce([
		line(
			1,
			"W",
			"A long message that takes more than one line of the phone bubble, to test its height on a narrow screen",
		),
	]);

	const box = bubble.getBoundingClientRect();
	const top = [...root.querySelectorAll(".card")]
		.map((card) => card.getBoundingClientRect())
		.filter((card) => card.height > 0)
		.sort((a, b) => a.top - b.top)[0];
	if (!top) throw new Error("the table has no cards");
	expect(getComputedStyle(bubble).visibility).toBe("visible");
	expect(getComputedStyle(bubble).pointerEvents).toBe("none");
	expect(box.height).toBeGreaterThan(40);
	expect(box.top).toBeGreaterThanOrEqual(0);
	expect(box.bottom).toBeLessThan(top.top);

	const card = root.querySelector<HTMLButtonElement>(
		'[data-testid="hand-N"] .card[data-card="SA"]',
	);
	if (!card) throw new Error("the card is missing");
	const before = card.getBoundingClientRect().top;
	await userEvent.click(card);

	expect(handlers.act).toHaveBeenCalledWith({ type: "play", card: "SA" });
	expect(bubble.dataset.shown).toBe("false");
	expect(card.getBoundingClientRect().top).toBe(before);
	expect(tile).not.toHaveBeenCalledWith("W", undefined);
	section.dispose();
});

it("removes the bubble at the first key press", async () => {
	vi.useRealTimers();
	const { bubble, announce } = mount();
	document.body.append(bubble);
	announce([line(1, "W", "hello")]);
	await userEvent.keyboard("a");
	expect(bubble.dataset.shown).toBe("false");
});

it("turns the picture area of the sender's desktop tile into the message, with a dashed outline for a whisper", async () => {
	vi.useRealTimers();
	await page.viewport(1920, 1080);
	const { root, section } = renderView(playView(), "desktop");
	const tile = root.querySelector<HTMLElement>('[data-testid="tile-W"]');
	const message = root.querySelector<HTMLElement>(
		'[data-testid="tile-message-W"]',
	);
	const caption = tile?.querySelector<HTMLElement>(".tile-caption");
	if (!tile || !message || !caption) throw new Error("the tile is missing");
	expect(getComputedStyle(message).visibility).toBe("hidden");

	section.say("W", {
		from: "W",
		label: "W - playerW",
		text: "<b>Nicely</b> played!",
		whisper: false,
	});
	await expect.poll(() => getComputedStyle(message).transform).toBe("none");
	const box = message.getBoundingClientRect();
	const outer = tile.getBoundingClientRect();
	expect(getComputedStyle(message).visibility).toBe("visible");
	expect(message.getAttribute("aria-hidden")).toBe("true");
	expect(message.querySelector("b")).toBeNull();
	expect(message.textContent).toBe("<b>Nicely</b> played!");
	expect(message.dataset.size).toBe("short");
	expect(Math.abs(box.left - outer.left)).toBeLessThan(1);
	expect(Math.abs(box.right - outer.right)).toBeLessThan(1);
	expect(Math.abs(box.top - outer.top)).toBeLessThan(1);
	expect(
		Math.abs(box.bottom - caption.getBoundingClientRect().top),
	).toBeLessThan(1);
	expect(getComputedStyle(message).outlineStyle).toBe("none");

	section.say("W", {
		from: "W",
		label: "W - playerW",
		text: "a".repeat(500),
		whisper: true,
	});
	expect(message.dataset.size).toBe("long");
	expect(getComputedStyle(message).outlineStyle).toBe("dashed");
	expect(message.querySelector(".tile-message-audience")?.textContent).toBe(
		"Whisper to you",
	);
	expect(message.scrollWidth).toBeLessThanOrEqual(message.clientWidth);
	const text = message.querySelector<HTMLElement>(".tile-message-text");
	expect(text?.getBoundingClientRect().bottom).toBeLessThanOrEqual(
		message.getBoundingClientRect().bottom,
	);

	section.say("W", undefined);
	await expect.poll(() => getComputedStyle(message).visibility).toBe("hidden");
	section.dispose();
});

it("shows no tile message on a phone, and no bubble on the desktop", async () => {
	vi.useRealTimers();
	const { root, section } = renderMobile(playView());
	section.say("W", {
		from: "W",
		label: "W - playerW",
		text: "hello",
		whisper: false,
	});
	const message = root.querySelector<HTMLElement>(
		'[data-testid="tile-message-W"]',
	);
	expect(message?.getClientRects()).toHaveLength(0);
	section.dispose();

	await page.viewport(1920, 1080);
	const desktop = renderView(playView(), "desktop");
	const { bubble, announce } = mount();
	desktop.root.closest(".room")?.append(bubble);
	announce([line(1, "W", "hello")]);
	expect(getComputedStyle(bubble).display).toBe("none");
	desktop.section.dispose();
});
