import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import "../../src/ui/style.css";
import { englishTranslator } from "../../src/i18n";
import type { Seat } from "../../src/protocol";
import {
	type ChatLine,
	NOTHING_READ,
	type ReadMark,
	type Recipient,
} from "../../src/ui/chat-model";
import { chatPanel } from "../../src/ui/chat-panel";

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

/** The desktop room column: a sidebar of the given height above the conversation, on the Full HD canvas. */
async function mount(
	sidebarHeight: number,
	send = vi.fn((_text: string, _to: Seat | null) => true),
) {
	await page.viewport(1920, 1080);
	const read = vi.fn<(mark: ReadMark) => void>();
	const again = vi.fn<(id: number) => void>();
	const panel = chatPanel(englishTranslator, { send, read, again });
	const main = document.createElement("main");
	main.dataset.screen = "table";
	main.dataset.form = "desktop";
	const room = document.createElement("section");
	room.className = "room";
	room.dataset.form = "desktop";
	room.dataset.layout = "desktop";
	const stage = document.createElement("div");
	stage.className = "stage";
	const side = document.createElement("div");
	side.className = "table-side";
	const sidebar = document.createElement("div");
	sidebar.className = "table-sidebar";
	const filler = document.createElement("div");
	filler.style.flex = "none";
	filler.style.height = `${sidebarHeight}px`;
	sidebar.append(filler);
	side.append(sidebar, panel.element);
	room.append(stage, side);
	main.append(room);
	document.body.replaceChildren(main);
	const thread = panel.element.querySelector<HTMLElement>(
		"[data-testid='chat-thread']",
	);
	const draft = panel.element.querySelector<HTMLTextAreaElement>(
		"[data-testid='chat-draft']",
	);
	if (!thread || !draft) throw new Error("conversation parts are missing");
	return { panel, thread, draft, sidebar, read, send, again };
}

const TO: Recipient[] = [
	{ seat: "W", name: "Anna", allowed: true },
	{ seat: "N", name: "Béla", allowed: false },
	{ seat: "E", name: "Cili", allowed: true },
];

function radio(panel: { element: HTMLElement }, label: string) {
	const found = [
		...panel.element.querySelectorAll<HTMLLabelElement>(".chat-to-choice"),
	].find((item) => item.textContent === label);
	const input = found?.querySelector("input");
	if (!input) throw new Error(`no choice ${label}`);
	return input;
}

function whispered(from: Seat, to: Seat, state: ChatLine["state"]): ChatLine {
	const names = { N: "Béla", E: "Cili", S: "Dani", W: "Anna" };
	return {
		key: "w7",
		from,
		name: names[from],
		text: "psst",
		to,
		toName: names[to],
		state,
		whisper: 7,
	};
}

it("sends to everyone by default and to one player only after the player selects that player", async () => {
	const { panel, draft, send } = await mount(400);
	panel.render({ seat: "S", lines: [], mark: NOTHING_READ, recipients: TO });
	const row = panel.element.querySelector<HTMLElement>(
		"[data-testid='chat-to']",
	);
	expect(row?.getClientRects()).toHaveLength(0);

	panel.focus();
	expect(row?.getClientRects()).toHaveLength(1);
	expect(radio(panel, "Everyone").checked).toBe(true);
	expect(getComputedStyle(draft).outlineStyle).not.toBe("dashed");
	await userEvent.keyboard("all{Enter}");
	expect(send).toHaveBeenLastCalledWith("all", null);

	await userEvent.click(radio(panel, "Cili").closest("label") as HTMLElement);
	expect(document.activeElement).toBe(draft);
	expect(draft.placeholder).toBe("Whisper to Cili…");
	expect(draft.getAttribute("aria-label")).toBe("Whisper to Cili");
	expect(getComputedStyle(draft).outlineStyle).toBe("dashed");
	await userEvent.keyboard("one{Enter}");
	expect(send).toHaveBeenLastCalledWith("one", "E");

	await userEvent.keyboard("two{Enter}");
	expect(send).toHaveBeenLastCalledWith("two", "E");
});

it("disables a partner that the rule forbids and says why", async () => {
	const { panel } = await mount(400);
	panel.render({ seat: "S", lines: [], mark: NOTHING_READ, recipients: TO });
	panel.focus();

	expect(radio(panel, "Béla").disabled).toBe(true);
	expect(panel.element.querySelector(".chat-to-reason")?.textContent).toBe(
		"Partners cannot whisper during the deal.",
	);
});

it("keeps the draft and never falls back to everyone when the selected player becomes forbidden or leaves", async () => {
	const { panel, draft, send } = await mount(400);
	panel.render({ seat: "S", lines: [], mark: NOTHING_READ, recipients: TO });
	panel.focus();
	await userEvent.click(radio(panel, "Cili").closest("label") as HTMLElement);
	await userEvent.keyboard("secret");

	const forbidden = TO.map((item) => ({ ...item, allowed: item.seat === "W" }));
	panel.render({
		seat: "S",
		lines: [],
		mark: NOTHING_READ,
		recipients: forbidden,
	});
	await userEvent.keyboard("{Enter}");
	expect(send).not.toHaveBeenCalled();
	expect(draft.value).toBe("secret");
	expect(radio(panel, "Cili").checked).toBe(true);
	expect(radio(panel, "Everyone").checked).toBe(false);

	panel.render({
		seat: "S",
		lines: [],
		mark: NOTHING_READ,
		recipients: TO.slice(0, 1),
	});
	await userEvent.keyboard("{Enter}");
	expect(send).not.toHaveBeenCalled();
	expect(radio(panel, "Cili").checked).toBe(true);
	expect(panel.element.querySelector(".chat-to-reason")?.textContent).toBe(
		"Cili is not connected.",
	);

	panel.render({ seat: "S", lines: [], mark: NOTHING_READ, recipients: TO });
	await userEvent.keyboard("{Enter}");
	expect(send).toHaveBeenCalledWith("secret", "E");
});

it("marks a whisper line with a dashed sign and its audience, and a room message never, whatever its text", async () => {
	const { panel, thread } = await mount(400);
	panel.render({
		seat: "S",
		lines: [line(1, "Anna", "to you"), whispered("W", "S", "delivered")],
		mark: NOTHING_READ,
		recipients: TO,
	});
	const [room, whisper] = [...thread.children] as HTMLElement[];

	expect(room?.dataset.audience).toBe("room");
	expect(room?.querySelector(".chat-audience")).toBeNull();
	expect(
		getComputedStyle(room?.querySelector(".chat-body") as Element)
			.borderInlineStartStyle,
	).not.toBe("dashed");
	expect(whisper?.dataset.audience).toBe("whisper");
	expect(whisper?.querySelector(".chat-audience")?.textContent).toBe("to you");
	expect(
		getComputedStyle(whisper?.querySelector(".chat-body") as Element)
			.borderInlineStartStyle,
	).toBe("dashed");
});

it("selects the sender for a private answer at a click on the name, but not a forbidden sender", async () => {
	const { panel, thread, draft } = await mount(400);
	panel.render({
		seat: "S",
		lines: [line(1, "Anna", "hello"), { ...line(2, "Béla", "hi"), from: "N" }],
		mark: NOTHING_READ,
		recipients: TO,
	});
	const names = thread.querySelectorAll<HTMLElement>(".chat-from");

	expect(names[1]?.tagName).toBe("SPAN");
	await userEvent.click(names[0] as HTMLElement);
	expect(radio(panel, "Anna").checked).toBe(true);
	expect(document.activeElement).toBe(draft);
});

it("names each sender with the seat, so two bots of the same name differ", async () => {
	const { panel, thread } = await mount(400);
	const bot = (seq: number, from: Seat): ChatLine => ({
		...line(seq, "Bot", "Nice"),
		from,
		bot: true,
	});
	panel.render({
		seat: "S",
		lines: [line(1, "Anna", "hello"), bot(2, "N"), bot(3, "E")],
		mark: NOTHING_READ,
		recipients: TO,
	});

	expect(
		Array.from(
			thread.querySelectorAll(".chat-from"),
			(name) => name.textContent,
		),
	).toEqual(["Anna (W)", "Bot (N)", "Bot (E)"]);

	panel.element
		.closest<HTMLElement>(".room")
		?.setAttribute("data-layout", "compact");
	panel.render({
		seat: "S",
		lines: [bot(4, "N")],
		mark: NOTHING_READ,
		recipients: TO,
	});
	expect(
		panel.element.querySelector<HTMLTextAreaElement>(
			"[data-testid='chat-draft']",
		)?.placeholder,
	).toBe("1 new · Bot (N): Nice");
});

it("offers to send an own whisper again when it was not delivered", async () => {
	const { panel, thread, again } = await mount(400);
	panel.render({
		seat: "S",
		lines: [whispered("S", "E", "not-delivered")],
		mark: NOTHING_READ,
		recipients: TO,
	});

	expect(thread.querySelector(".chat-audience")?.textContent).toBe("to Cili");
	expect(thread.querySelector(".chat-status")?.textContent).toContain(
		"Not delivered",
	);
	await userEvent.click(thread.querySelector(".chat-again") as HTMLElement);
	expect(again).toHaveBeenCalledWith(7);
});

it("does not offer Send again while the rule forbids the receiver or the receiver is not connected", async () => {
	const { panel, thread } = await mount(400);
	const lines = [whispered("S", "E", "not-delivered")];
	panel.render({
		seat: "S",
		lines,
		mark: NOTHING_READ,
		recipients: TO.map((item) => ({ ...item, allowed: item.seat !== "E" })),
	});
	expect(thread.querySelector(".chat-status")?.textContent).toContain(
		"Not delivered",
	);
	expect(thread.querySelector(".chat-again")).toBeNull();

	panel.render({
		seat: "S",
		lines,
		mark: NOTHING_READ,
		recipients: TO.filter((item) => item.seat !== "E"),
	});
	expect(thread.querySelector(".chat-again")).toBeNull();
});

/** The conversation is the bottom quarter of the 1080px column. */
function quarter(panel: { element: HTMLElement }): void {
	const box = panel.element.getBoundingClientRect();
	expect(box.height).toBeCloseTo(1080 / 4, 0);
	expect(box.bottom).toBeCloseTo(1080, 0);
}

it("keeps the conversation in the bottom quarter while a taller sidebar scrolls above it", async () => {
	const { panel, thread, draft, sidebar } = await mount(1400);
	panel.render({ seat: "S", lines: LINES, mark: NOTHING_READ, recipients: [] });

	quarter(panel);
	expect(sidebar.getBoundingClientRect().bottom).toBeLessThanOrEqual(
		panel.element.getBoundingClientRect().top,
	);
	expect(sidebar.scrollHeight).toBeGreaterThan(sidebar.clientHeight);
	expect(thread.clientHeight).toBeGreaterThan(0);
	expect(draft.getBoundingClientRect().height).toBeGreaterThan(30);
});

it("gives a short sidebar the free height and keeps the conversation in the bottom quarter", async () => {
	const { panel, sidebar } = await mount(100);
	panel.render({ seat: "S", lines: LINES, mark: NOTHING_READ, recipients: [] });

	quarter(panel);
	expect(sidebar.getBoundingClientRect().height).toBeGreaterThan(1080 / 2);
});

it("shows the last messages above the composer and marks them as read", async () => {
	const { panel, thread, draft, read } = await mount(400);
	panel.render({ seat: "S", lines: LINES, mark: NOTHING_READ, recipients: [] });

	const last = thread.lastElementChild as HTMLElement;
	expect(last.textContent).toContain("hello");
	expect(last.getBoundingClientRect().top).toBeGreaterThanOrEqual(
		thread.getBoundingClientRect().top,
	);
	expect(
		draft.getBoundingClientRect().top - last.getBoundingClientRect().bottom,
	).toBeLessThan(20);
	expect(read).toHaveBeenCalledWith({ seq: 2, whisper: 0 });
	expect(draft.placeholder).toBe("Say something to the table…");
});

it("shows six lines in the bottom quarter while the composer has focus, and Escape returns to the game", async () => {
	const { panel, thread, draft, read } = await mount(1400);
	panel.render({ seat: "S", lines: LINES, mark: NOTHING_READ, recipients: [] });

	panel.focus();
	quarter(panel);
	const lineHeight = Number.parseFloat(getComputedStyle(thread).lineHeight);
	expect(thread.clientHeight).toBeGreaterThanOrEqual(6 * lineHeight);
	expect(draft.getBoundingClientRect().bottom).toBeLessThanOrEqual(1080);
	expect(read).toHaveBeenCalledWith({ seq: 2, whisper: 0 });

	await userEvent.keyboard("{Escape}");
	expect(document.activeElement).not.toBe(draft);
	quarter(panel);
});

it("keeps a long draft inside the bottom quarter by shortening the thread", async () => {
	const { panel, thread, draft } = await mount(1400);
	panel.render({ seat: "S", lines: LINES, mark: NOTHING_READ, recipients: [] });

	panel.focus();
	await userEvent.keyboard(
		"one{Shift>}{Enter}{/Shift}two{Shift>}{Enter}{/Shift}three{Shift>}{Enter}{/Shift}four",
	);
	quarter(panel);
	const box = panel.element.getBoundingClientRect();
	expect(draft.getBoundingClientRect().bottom).toBeLessThanOrEqual(box.bottom);
	expect(thread.getBoundingClientRect().top).toBeGreaterThanOrEqual(box.top);
});

it("sends with Enter, adds a line with Shift+Enter, and keeps a draft that was not sent", async () => {
	const { panel, draft, send } = await mount(400);
	panel.render({ seat: "S", lines: [], mark: NOTHING_READ, recipients: [] });

	panel.focus();
	await userEvent.keyboard("one{Shift>}{Enter}{/Shift}two");
	expect(send).not.toHaveBeenCalled();
	expect(draft.value).toBe("one\ntwo");

	await userEvent.keyboard("{Enter}");
	expect(send).toHaveBeenCalledWith("one\ntwo", null);
	expect(draft.value).toBe("");

	send.mockReturnValue(false);
	await userEvent.keyboard("kept{Enter}");
	expect(draft.value).toBe("kept");

	draft.value = "   ";
	await userEvent.keyboard("{Enter}");
	expect(send).toHaveBeenCalledTimes(2);
});

it("shows message text as text and names the own lines You", async () => {
	const { panel, thread } = await mount(400);
	panel.render({
		seat: "S",
		lines: [line(1, "Dani", "<img src=x> **bold**")],
		mark: NOTHING_READ,
		recipients: [],
	});

	expect(thread.querySelector("img")).toBeNull();
	expect(thread.querySelector(".chat-text")?.textContent).toBe(
		"<img src=x> **bold**",
	);
	expect(thread.querySelector(".chat-from")?.textContent).toBe("You");
});

it("does not mark messages as read while the panel is not displayed, as on a phone", async () => {
	const { panel, read } = await mount(400);
	panel.element
		.closest<HTMLElement>(".room")
		?.setAttribute("data-layout", "compact");
	panel.render({ seat: "S", lines: LINES, mark: NOTHING_READ, recipients: [] });

	expect(panel.element.getClientRects()).toHaveLength(0);
	expect(read).not.toHaveBeenCalled();
	expect(panel.element.dataset.unread).toBe("2");
});
