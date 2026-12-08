import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import "../../src/ui/style.css";
import { englishTranslator } from "../../src/i18n";
import {
	type ChatLine,
	NOTHING_READ,
	type ReadMark,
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
async function mount(sidebarHeight: number, send = vi.fn(() => true)) {
	await page.viewport(1920, 1080);
	const read = vi.fn<(mark: ReadMark) => void>();
	const panel = chatPanel(englishTranslator, { send, read });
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
	return { panel, thread, draft, sidebar, read, send };
}

it("gives the thread no lines while the sidebar fills the column, and shows what is new in the composer", async () => {
	const { panel, thread, draft, sidebar, read } = await mount(1400);
	panel.render({ seat: "S", lines: LINES, mark: NOTHING_READ });

	expect(thread.clientHeight).toBe(0);
	expect(draft.getBoundingClientRect().bottom).toBeLessThanOrEqual(1080);
	expect(draft.getBoundingClientRect().height).toBeGreaterThan(30);
	expect(sidebar.scrollHeight).toBeGreaterThan(sidebar.clientHeight);
	expect(draft.placeholder).toBe("2 new · Anna: hello");
	expect(read).not.toHaveBeenCalled();
});

it("shows the last messages in the height that the sidebar leaves free and marks them as read", async () => {
	const { panel, thread, draft, read } = await mount(400);
	panel.render({ seat: "S", lines: LINES, mark: NOTHING_READ });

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

it("expands the thread to six lines while the composer has focus, and Escape returns to the game", async () => {
	const { panel, thread, draft, read } = await mount(1400);
	panel.render({ seat: "S", lines: LINES, mark: NOTHING_READ });

	panel.focus();
	const lineHeight = Number.parseFloat(getComputedStyle(thread).lineHeight);
	expect(thread.clientHeight).toBeGreaterThanOrEqual(6 * lineHeight);
	expect(draft.getBoundingClientRect().bottom).toBeLessThanOrEqual(1080);
	expect(read).toHaveBeenCalledWith({ seq: 2, whisper: 0 });

	await userEvent.keyboard("{Escape}");
	expect(document.activeElement).not.toBe(draft);
	expect(thread.clientHeight).toBe(0);
});

it("sends with Enter, adds a line with Shift+Enter, and keeps a draft that was not sent", async () => {
	const send = vi.fn(() => true);
	const { panel, draft } = await mount(400, send);
	panel.render({ seat: "S", lines: [], mark: NOTHING_READ });

	panel.focus();
	await userEvent.keyboard("one{Shift>}{Enter}{/Shift}two");
	expect(send).not.toHaveBeenCalled();
	expect(draft.value).toBe("one\ntwo");

	await userEvent.keyboard("{Enter}");
	expect(send).toHaveBeenCalledWith("one\ntwo");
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
	panel.render({ seat: "S", lines: LINES, mark: NOTHING_READ });

	expect(panel.element.getClientRects()).toHaveLength(0);
	expect(read).not.toHaveBeenCalled();
	expect(panel.element.dataset.unread).toBe("2");
});
