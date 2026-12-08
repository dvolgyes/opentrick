import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import "../../src/ui/style.css";
import { englishTranslator } from "../../src/i18n";
import type { Seat } from "../../src/protocol";
import {
	type ChatLine,
	NOTHING_READ,
	type ReadMark,
} from "../../src/ui/chat-model";
import { chatSheet, keyboardInset } from "../../src/ui/chat-sheet";
import {
	playView,
	renderMobile,
	renderView,
} from "./table-mobile-play-fixtures";

afterEach(async () => {
	document.body.replaceChildren();
	await page.viewport(414, 896);
});

function line(seq: number, name: string, text: string): ChatLine {
	return {
		key: `r${seq}`,
		from: name === "Dani" ? "S" : "W",
		name,
		text,
		to: null,
		state: "delivered",
		seq,
	};
}

const LINES = [line(1, "Anna", "Good luck all"), line(2, "Anna", "hello")];

const TO = [
	{ seat: "W" as const, name: "Anna", allowed: true },
	{ seat: "E" as const, name: "Cili", allowed: true },
];

async function mount(send = vi.fn((_text: string, _to: Seat | null) => true)) {
	await page.viewport(390, 740);
	const read = vi.fn<(mark: ReadMark) => void>();
	const again = vi.fn<(id: number) => void>();
	const sheet = chatSheet(englishTranslator, window, { send, read, again });
	document.body.append(sheet.element);
	sheet.render({ seat: "S", lines: LINES, mark: NOTHING_READ, recipients: [] });
	const part = <T extends HTMLElement>(id: string): T => {
		const node = sheet.element.querySelector<T>(`[data-testid='${id}']`);
		if (!node) throw new Error(`${id} is missing`);
		return node;
	};
	return {
		sheet,
		send,
		read,
		draft: part<HTMLTextAreaElement>("chat-sheet-draft"),
		sendButton: part<HTMLButtonElement>("chat-sheet-send"),
		thread: part("chat-sheet-thread"),
		phrases: part("chat-phrases"),
	};
}

it("opens at the bottom of the screen with the field focused, the last messages above it, and marks them as read", async () => {
	const { sheet, draft, thread, read } = await mount();
	expect(sheet.element.open).toBe(false);
	expect(read).not.toHaveBeenCalled();

	sheet.open();
	const box = sheet.element.getBoundingClientRect();
	expect(sheet.element.matches(":modal")).toBe(true);
	expect(document.activeElement).toBe(draft);
	expect(Math.abs(box.bottom - window.innerHeight)).toBeLessThan(1);
	expect(box.left).toBe(0);
	expect(box.width).toBe(390);
	expect(box.top).toBeGreaterThan(window.innerHeight * 0.3);
	expect(thread.textContent).toContain("hello");
	expect(thread.getBoundingClientRect().bottom).toBeLessThanOrEqual(
		draft.getBoundingClientRect().top,
	);
	expect(read).toHaveBeenCalledWith({ seq: 2, whisper: 0 });
});

it("sends with the button, then closes, so one tap returns the player to the game", async () => {
	const { sheet, draft, sendButton, send } = await mount();
	sheet.open();
	expect(sendButton.disabled).toBe(true);
	await userEvent.type(draft, "Well bid");
	expect(sendButton.disabled).toBe(false);
	await userEvent.click(sendButton);

	expect(send).toHaveBeenCalledWith("Well bid", null);
	expect(sheet.element.open).toBe(false);
	expect(draft.value).toBe("");
});

it("whispers to a selected player with a dashed field, keeps the receiver with a kept draft, and starts the next empty opening at everyone", async () => {
	const { sheet, draft, sendButton, send } = await mount();
	sheet.render({ seat: "S", lines: LINES, mark: NOTHING_READ, recipients: TO });
	sheet.open();
	const choice = (label: string): HTMLInputElement => {
		const input = [
			...sheet.element.querySelectorAll<HTMLLabelElement>(".chat-to-choice"),
		]
			.find((item) => item.textContent === label)
			?.querySelector("input");
		if (!input) throw new Error(`no choice ${label}`);
		return input;
	};
	expect(choice("Everyone").checked).toBe(true);
	const target = choice("Cili").closest("label") as HTMLElement;
	expect(target.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);

	await userEvent.click(target);
	expect(draft.placeholder).toBe("Whisper to Cili…");
	expect(getComputedStyle(draft).outlineStyle).toBe("dashed");
	await userEvent.type(draft, "half");
	await userEvent.keyboard("{Escape}");
	expect(sheet.element.open).toBe(false);

	sheet.open();
	expect(choice("Cili").checked).toBe(true);
	sheet.render({
		seat: "S",
		lines: LINES,
		mark: NOTHING_READ,
		recipients: TO.slice(0, 1),
	});
	expect(sendButton.disabled).toBe(true);
	await userEvent.keyboard("{Enter}");
	expect(send).not.toHaveBeenCalled();

	sheet.render({ seat: "S", lines: LINES, mark: NOTHING_READ, recipients: TO });
	await userEvent.click(sendButton);
	expect(send).toHaveBeenCalledWith("half", "E");

	sheet.open();
	expect(choice("Everyone").checked).toBe(true);
	expect(getComputedStyle(draft).outlineStyle).not.toBe("dashed");
});

it("sends with Enter and adds a line with Shift+Enter", async () => {
	const { sheet, draft, send } = await mount();
	sheet.open();
	await userEvent.type(draft, "one{Shift>}{Enter}{/Shift}two");
	expect(send).not.toHaveBeenCalled();
	await userEvent.keyboard("{Enter}");
	expect(send).toHaveBeenCalledWith("one\ntwo", null);
	expect(sheet.element.open).toBe(false);
});

it("stays open with the draft and says why when the message is not sent", async () => {
	const { sheet, draft, sendButton } = await mount(vi.fn(() => false));
	sheet.open();
	await userEvent.type(draft, "x");
	await userEvent.click(sendButton);
	sheet.render({
		seat: "S",
		lines: LINES,
		mark: NOTHING_READ,
		recipients: [],
		note: "Not sent: too long.",
	});

	expect(sheet.element.open).toBe(true);
	expect(draft.value).toBe("x");
	expect(
		sheet.element.querySelector("[data-testid='chat-sheet-note']")?.textContent,
	).toBe("Not sent: too long.");
});

it("closes at a tap outside or at Escape and keeps the draft", async () => {
	const { sheet, draft } = await mount();
	sheet.open();
	await userEvent.type(draft, "half a thought");
	await userEvent.click(document.body, { position: { x: 195, y: 20 } });
	expect(sheet.element.open).toBe(false);

	sheet.open();
	expect(draft.value).toBe("half a thought");
	expect(document.activeElement).toBe(draft);
	await userEvent.keyboard("{Escape}");
	expect(sheet.element.open).toBe(false);
	expect(draft.value).toBe("half a thought");
});

it("offers one-tap phrases only while the draft is empty, with targets large enough for a thumb", async () => {
	const { sheet, draft, sendButton, phrases, send } = await mount();
	sheet.open();
	const buttons = [...phrases.querySelectorAll("button")];
	expect(buttons.map((node) => node.textContent)).toEqual([
		"GG",
		"N1",
		"Thanks",
		"Sorry",
	]);
	for (const node of [...buttons, sendButton]) {
		const box = node.getBoundingClientRect();
		expect(box.height).toBeGreaterThanOrEqual(44);
		expect(box.width).toBeGreaterThanOrEqual(44);
	}

	await userEvent.type(draft, "x");
	expect(phrases.getClientRects()).toHaveLength(0);
	await userEvent.clear(draft);
	expect(phrases.getClientRects()).toHaveLength(1);

	await userEvent.click(buttons[1] as HTMLButtonElement);
	expect(send).toHaveBeenCalledWith("N1", null);
	expect(sheet.element.open).toBe(false);
});

it("keeps the sheet above the keyboard: the inset is the part of the layout viewport below the visual viewport", () => {
	expect(keyboardInset(740, undefined)).toBe(0);
	expect(keyboardInset(740, { height: 740, offsetTop: 0 })).toBe(0);
	expect(keyboardInset(740, { height: 440, offsetTop: 0 })).toBe(300);
	expect(keyboardInset(740, { height: 440, offsetTop: 40 })).toBe(260);
	expect(keyboardInset(740, { height: 800, offsetTop: 0 })).toBe(0);
});

it("puts a chat button with the unread count in the phone top bar, and none on the desktop", async () => {
	await page.viewport(390, 740);
	const { root, handlers, section } = renderMobile(playView());
	const open = root.querySelector<HTMLButtonElement>(
		"[data-testid='chat-open']",
	);
	const bar = root.querySelector<HTMLElement>(".mobile-auction-topbar");
	if (!open || !bar) throw new Error("the chat button is missing");
	const box = open.getBoundingClientRect();
	const outer = bar.getBoundingClientRect();
	const settings = bar
		.querySelector(".mobile-auction-settings")
		?.getBoundingClientRect();
	expect(box.width).toBeGreaterThanOrEqual((settings?.width ?? 99) - 1);
	expect(box.height).toBeGreaterThanOrEqual((settings?.height ?? 99) - 1);
	expect(box.top).toBeGreaterThanOrEqual(outer.top);
	expect(box.bottom).toBeLessThanOrEqual(outer.bottom);
	expect(bar.scrollWidth).toBeLessThanOrEqual(bar.clientWidth);
	expect(open.getAttribute("aria-label")).toBe("Conversation");
	const badge = open.querySelector<HTMLElement>(".chat-badge");
	expect(badge?.getClientRects()).toHaveLength(0);

	section.unread(2, false);
	expect(badge?.textContent).toBe("2");
	expect(badge?.getClientRects()).toHaveLength(1);
	expect(open.getAttribute("aria-label")).toBe("Conversation, 2 new");
	expect(getComputedStyle(badge as HTMLElement).outlineStyle).not.toBe(
		"dashed",
	);
	section.unread(3, true);
	expect(getComputedStyle(badge as HTMLElement).outlineStyle).toBe("dashed");
	section.unread(0, false);
	expect(badge?.getClientRects()).toHaveLength(0);

	await userEvent.click(open);
	expect(handlers.chat).toHaveBeenCalledOnce();
	section.dispose();

	await page.viewport(1920, 1080);
	const desktop = renderView(playView(), "desktop");
	expect(
		desktop.root.querySelector("[data-testid='chat-open']")?.getClientRects() ??
			[],
	).toHaveLength(0);
	desktop.section.dispose();
});
