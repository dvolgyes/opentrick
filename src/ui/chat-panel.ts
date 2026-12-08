import type { Translate } from "../i18n";
import type { Seat } from "../protocol";
import { type ChatLine, type ReadMark, readMark, unread } from "./chat-model";
import { el } from "./dom";
import { TEXT } from "./model";

/** The desktop conversation: a thread that takes the height the sidebar leaves free, and a one-line composer. */

export interface ChatView {
	readonly seat: Seat;
	readonly lines: readonly ChatLine[];
	readonly mark: ReadMark;
	/** A send hint or the reason why the last message was not sent. */
	readonly note?: string;
}

export interface ChatHandlers {
	/** Sends a room message; false keeps the draft. */
	send(text: string): boolean;
	/** The player saw the conversation up to this mark. */
	read(mark: ReadMark): void;
}

export interface ChatPanel {
	readonly element: HTMLElement;
	render(view: ChatView): void;
	focus(): void;
}

/** What a line says about its delivery; empty for a delivered line. */
export function stateText(line: ChatLine, t: Translate): string {
	switch (line.state) {
		case "delivered":
			return "";
		case "sending":
			return t("Sending");
		case "pending":
			return line.reason ?? t("Pending — waiting for the host");
		case "undone":
			return t(TEXT.undone);
		case "not-delivered":
			return t("Not delivered");
		case "not-sent":
			return t("Not sent: {reason}", { reason: line.reason ?? t("failed") });
	}
}

/** One line of a thread: who, what, and the delivery state when it is not delivered. */
export function lineItem(
	line: ChatLine,
	seat: Seat,
	t: Translate,
): HTMLElement {
	const status = stateText(line, t);
	const text = el(
		"span",
		{ className: "chat-text", attrs: { dir: "auto" } },
		line.text,
	);
	return el(
		"li",
		{
			className: "chat-line",
			attrs: {
				"data-key": line.key,
				"data-state": line.state,
				"data-audience": line.to === null ? "room" : "whisper",
			},
		},
		el(
			"span",
			{ className: "chat-from", attrs: { dir: "auto" } },
			line.from === seat ? t("You") : line.name,
		),
		el(
			"span",
			{ className: "chat-body" },
			text,
			...(status === ""
				? []
				: [el("span", { className: "chat-status" }, status)]),
		),
	);
}

export function chatPanel(t: Translate, handlers: ChatHandlers): ChatPanel {
	const thread = el("ol", {
		className: "chat-thread",
		attrs: {
			role: "log",
			"aria-live": "polite",
			"aria-label": t("Conversation"),
			"data-testid": "chat-thread",
		},
	});
	const draft = el("textarea", {
		className: "chat-draft",
		attrs: {
			rows: "1",
			maxlength: "2000",
			enterkeyhint: "send",
			"aria-label": t("Message to the table"),
			"data-testid": "chat-draft",
		},
	});
	const keys = el(
		"p",
		{ className: "chat-keys" },
		t("Enter sends · Shift+Enter new line · Esc back to the game"),
	);
	const note = el("p", {
		className: "chat-note",
		attrs: { role: "status", "data-testid": "chat-note" },
	});
	const element = el(
		"section",
		{
			className: "chat-panel",
			attrs: { "aria-label": t("Conversation"), "data-testid": "chat-panel" },
		},
		thread,
		draft,
		keys,
		note,
	);

	let view: ChatView | undefined;
	let drawn = "";

	const expanded = (): boolean => element.dataset.expanded === "true";

	const resize = (): void => {
		draft.style.height = "auto";
		draft.style.height = `${draft.scrollHeight + 2}px`;
	};

	/** A line of the thread is in view, so the player can read the newest messages. */
	const inView = (): boolean => {
		const last = thread.lastElementChild;
		const name = last?.firstElementChild;
		return (
			name instanceof HTMLElement &&
			name.offsetHeight > 0 &&
			thread.clientHeight >= name.offsetHeight
		);
	};

	function refresh(): void {
		if (!view) return;
		const { lines, seat } = view;
		const key = lines.map((line) => `${line.key}:${line.state}`).join("|");
		if (key !== drawn) {
			drawn = key;
			thread.replaceChildren(...lines.map((line) => lineItem(line, seat, t)));
			thread.scrollTop = thread.scrollHeight;
		}
		let mark = view.mark;
		if (expanded() || inView()) {
			mark = readMark(lines);
			if (mark.seq !== view.mark.seq || mark.whisper !== view.mark.whisper)
				handlers.read(mark);
		}
		const fresh = unread(lines, seat, mark);
		element.dataset.unread = String(fresh.count);
		draft.placeholder =
			fresh.latest === undefined
				? t("Say something to the table…")
				: t("{count} new · {name}: {text}", {
						count: fresh.count,
						name: fresh.latest.name,
						text: fresh.latest.text,
					});
		note.textContent = view.note ?? "";
		note.hidden = note.textContent === "";
	}

	element.addEventListener("focusin", () => {
		element.dataset.expanded = "true";
		refresh();
		thread.scrollTop = thread.scrollHeight;
	});
	element.addEventListener("focusout", (event) => {
		if (
			event.relatedTarget instanceof Node &&
			element.contains(event.relatedTarget)
		)
			return;
		delete element.dataset.expanded;
	});
	draft.addEventListener("input", resize);
	draft.addEventListener("keydown", (event) => {
		if (event.key === "Escape") {
			draft.blur();
			return;
		}
		if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
		event.preventDefault();
		if (draft.value.trim() === "") return;
		if (handlers.send(draft.value)) {
			draft.value = "";
			resize();
		}
	});

	return {
		element,
		render(next) {
			view = next;
			refresh();
		},
		focus() {
			draft.focus();
		},
	};
}
