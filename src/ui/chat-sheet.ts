import type { Translate } from "../i18n";
import { readMark } from "./chat-model";
import {
	address,
	type ChatHandlers,
	type ChatView,
	lineItem,
	pickable,
	threadKey,
} from "./chat-panel";
import { recipientRow } from "./chat-recipients";
import { button, el } from "./dom";
import { TEXT } from "./model";

export interface ChatSheet {
	readonly element: HTMLDialogElement;
	render(view: ChatView): void;
	/**
	 * Opens the sheet with the field focused. A draft of the last opening is kept with its receiver, so a
	 * text written for one player never turns into a message to the table. Without a draft the sheet starts
	 * at Everyone.
	 */
	open(): void;
}

/** The height that the on-screen keyboard covers at the bottom of the layout viewport. */
export function keyboardInset(
	layoutHeight: number,
	viewport: Pick<VisualViewport, "height" | "offsetTop"> | undefined | null,
): number {
	if (!viewport) return 0;
	return Math.max(
		0,
		Math.round(layoutHeight - viewport.height - viewport.offsetTop),
	);
}

/**
 * The phone conversation: a sheet at the bottom of the screen with the last messages, one-tap phrases and the
 * composer. It stays above the on-screen keyboard. Sending closes it, so the player is back in the game; a tap
 * outside closes it and keeps the draft.
 */
export function chatSheet(
	t: Translate,
	win: Window,
	handlers: ChatHandlers,
): ChatSheet {
	const thread = el("ol", {
		className: "chat-thread",
		attrs: {
			role: "log",
			"aria-live": "polite",
			"aria-label": t("Conversation"),
			"data-testid": "chat-sheet-thread",
		},
	});
	const draft = el("textarea", {
		className: "chat-draft",
		attrs: {
			rows: "1",
			maxlength: "2000",
			enterkeyhint: "send",
			placeholder: t("Say something to the table…"),
			"aria-label": t("Message to the table"),
			"data-testid": "chat-sheet-draft",
		},
	});
	const send = button(t(TEXT.send), () => submit(draft.value), {
		className: "chat-sheet-send",
		attrs: { "data-testid": "chat-sheet-send" },
	});
	const phrases = el(
		"div",
		{
			className: "chat-phrases",
			attrs: {
				role: "group",
				"aria-label": t("Quick messages"),
				"data-testid": "chat-phrases",
			},
		},
		...["GG", "N1", t("Thanks"), t("Sorry")].map((phrase) =>
			button(phrase, () => submit(phrase)),
		),
	);
	const note = el("p", {
		className: "chat-note",
		attrs: { role: "status", "data-testid": "chat-sheet-note" },
	});
	let view: ChatView | undefined;
	let drawn = "";
	const to = recipientRow(t, "chat-sheet-to", () => {
		refresh();
		resize();
	});
	const body = el(
		"div",
		{ className: "chat-sheet-body" },
		thread,
		phrases,
		to.element,
		el("div", { className: "chat-sheet-compose" }, draft, send),
		note,
	);
	const element: HTMLDialogElement = el(
		"dialog",
		{
			className: "chat-sheet",
			attrs: { "aria-label": t("Conversation"), "data-testid": "chat-sheet" },
		},
		body,
	);

	function resize(): void {
		draft.style.height = "auto";
		draft.style.height = `${draft.scrollHeight + 2}px`;
		const blocked = to.blocked() !== "";
		send.disabled = blocked || draft.value.trim() === "";
		phrases.hidden = blocked || draft.value !== "";
	}

	function submit(text: string): void {
		if (text.trim() === "" || to.blocked() !== "") return;
		if (!handlers.send(text, to.value())) return;
		if (text === draft.value) draft.value = "";
		resize();
		element.close();
	}

	function place(): void {
		const viewport = win.visualViewport;
		element.style.setProperty(
			"--keyboard-inset",
			`${keyboardInset(win.innerHeight, viewport)}px`,
		);
		element.style.setProperty(
			"--sheet-room",
			`${Math.round(viewport?.height ?? win.innerHeight)}px`,
		);
		thread.scrollTop = thread.scrollHeight;
	}

	function refresh(): void {
		if (!view) return;
		const { lines, seat } = view;
		const key = threadKey(view);
		if (key !== drawn) {
			drawn = key;
			const actions = {
				again: (id: number) => handlers.again(id),
				pick: (from: typeof seat) => to.select(from),
				pickable: pickable(view),
			};
			thread.replaceChildren(
				...lines.map((line) => lineItem(line, seat, t, actions)),
			);
			thread.scrollTop = thread.scrollHeight;
		}
		to.render(view.recipients);
		address(draft, to.name(), t);
		draft.placeholder =
			to.value() === null
				? t("Say something to the table…")
				: t("Whisper to {name}…", { name: to.name() });
		send.dataset.audience = draft.dataset.audience;
		resize();
		note.textContent = view.note ?? "";
		note.hidden = note.textContent === "";
		if (!element.open) return;
		const mark = readMark(lines);
		if (mark.seq !== view.mark.seq || mark.whisper !== view.mark.whisper)
			handlers.read(mark);
	}

	draft.addEventListener("input", resize);
	draft.addEventListener("keydown", (event) => {
		if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
		event.preventDefault();
		submit(draft.value);
	});
	element.addEventListener("click", (event) => {
		if (event.target === element) element.close();
	});
	element.addEventListener("close", () => {
		win.visualViewport?.removeEventListener("resize", place);
		win.visualViewport?.removeEventListener("scroll", place);
	});
	resize();

	return {
		element,
		render(next) {
			view = next;
			refresh();
		},
		open() {
			if (element.open) return;
			if (draft.value === "") to.select(null);
			element.showModal();
			win.visualViewport?.addEventListener("resize", place);
			win.visualViewport?.addEventListener("scroll", place);
			place();
			resize();
			refresh();
			draft.focus();
		},
	};
}
