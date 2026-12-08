import type { Translate } from "../i18n";
import type { Seat } from "../protocol";
import {
	type ChatLine,
	type ReadMark,
	type Recipient,
	readMark,
	unread,
} from "./chat-model";
import { recipientRow } from "./chat-recipients";
import { button, el } from "./dom";
import { TEXT } from "./model";

/** The desktop conversation: a thread that takes the height the sidebar leaves free, and a one-line composer. */

export interface ChatView {
	readonly seat: Seat;
	readonly lines: readonly ChatLine[];
	readonly mark: ReadMark;
	/** The players who can get a whisper from this seat now. */
	readonly recipients: readonly Recipient[];
	/** A send hint or the reason why the last message was not sent. */
	readonly note?: string;
}

export interface ChatHandlers {
	/** Sends to the table, or to one seat only; false keeps the draft. */
	send(text: string, to: Seat | null): boolean;
	/** Sends the whisper with this id again. */
	again(id: number): void;
	/** The player saw the conversation up to this mark. */
	read(mark: ReadMark): void;
}

export interface LineActions {
	again(id: number): void;
	/** Selects the sender of a line as the receiver of the next message. */
	pick(seat: Seat): void;
	/** The seats that `pick` can select now. */
	readonly pickable: ReadonlySet<Seat>;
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

/** The sender with the seat, for example "Bot (N)", so two bots of the same name differ. */
function speaker(line: ChatLine, t: Translate): string {
	return `${line.name} (${t(line.from)})`;
}

function sender(
	line: ChatLine,
	seat: Seat,
	t: Translate,
	actions: LineActions,
): HTMLElement {
	const label = speaker(line, t);
	if (line.from === seat || !actions.pickable.has(line.from))
		return el(
			"span",
			{ className: "chat-from", attrs: { dir: "auto" } },
			line.from === seat ? t("You") : label,
		);
	return button(label, () => actions.pick(line.from), {
		className: "chat-from",
		attrs: { dir: "auto", title: t("Whisper to {name}", { name: line.name }) },
	});
}

/**
 * One line of a thread: who, to whom when it is a whisper, what, and the delivery state when it is not
 * delivered. The audience comes from `line.to`, which the transport sets, never from the text.
 */
export function lineItem(
	line: ChatLine,
	seat: Seat,
	t: Translate,
	actions: LineActions,
): HTMLElement {
	const status = stateText(line, t);
	const text = el(
		"span",
		{ className: "chat-text", attrs: { dir: "auto" } },
		line.text,
	);
	const audience =
		line.to === null
			? []
			: [
					el(
						"span",
						{ className: "chat-audience", attrs: { dir: "auto" } },
						line.to === seat
							? t("to you")
							: t("to {name}", { name: line.toName ?? line.to }),
					),
				];
	const id = line.whisper;
	const again =
		id !== undefined &&
		line.state === "not-delivered" &&
		line.from === seat &&
		line.to !== null &&
		actions.pickable.has(line.to)
			? [
					button(t("Send again"), () => actions.again(id), {
						className: "chat-again",
					}),
				]
			: [];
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
		sender(line, seat, t, actions),
		el(
			"span",
			{ className: "chat-body" },
			...audience,
			text,
			...(status === ""
				? []
				: [el("span", { className: "chat-status" }, status, ...again)]),
		),
	);
}

/** What the thread shows; it is drawn again only when this changes. */
export function threadKey(view: ChatView): string {
	return JSON.stringify([
		view.lines.map((line) => [line.key, line.state]),
		[...pickable(view)],
	]);
}

/** The seats that can get a whisper now. */
export function pickable(view: ChatView): ReadonlySet<Seat> {
	return new Set(
		view.recipients.filter((item) => item.allowed).map((item) => item.seat),
	);
}

/** Marks the field as the start of a whisper, or of a message to the table. */
export function address(
	draft: HTMLTextAreaElement,
	name: string,
	t: Translate,
): void {
	draft.dataset.audience = name === "" ? "room" : "whisper";
	draft.setAttribute(
		"aria-label",
		name === "" ? t("Message to the table") : t("Whisper to {name}", { name }),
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
	let view: ChatView | undefined;
	let drawn = "";
	const to = recipientRow(t, "chat-to", () => refresh());
	const actions = (pickable: ReadonlySet<Seat>): LineActions => ({
		again: (id) => handlers.again(id),
		pick(seat) {
			to.select(seat);
			draft.focus();
		},
		pickable,
	});
	const element = el(
		"section",
		{
			className: "chat-panel",
			attrs: { "aria-label": t("Conversation"), "data-testid": "chat-panel" },
		},
		thread,
		to.element,
		draft,
		keys,
		note,
	);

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
		const key = threadKey(view);
		if (key !== drawn) {
			drawn = key;
			const act = actions(pickable(view));
			thread.replaceChildren(
				...lines.map((line) => lineItem(line, seat, t, act)),
			);
			thread.scrollTop = thread.scrollHeight;
		}
		to.render(view.recipients);
		address(draft, to.name(), t);
		let mark = view.mark;
		if (expanded() || inView()) {
			mark = readMark(lines);
			if (mark.seq !== view.mark.seq || mark.whisper !== view.mark.whisper)
				handlers.read(mark);
		}
		const fresh = unread(lines, seat, mark);
		element.dataset.unread = String(fresh.count);
		const quiet =
			to.value() === null
				? t("Say something to the table…")
				: t("Whisper to {name}…", { name: to.name() });
		draft.placeholder =
			fresh.latest === undefined
				? quiet
				: t("{count} new · {name}: {text}", {
						count: fresh.count,
						name: speaker(fresh.latest, t),
						text: fresh.latest.text,
					});
		note.textContent = view.note ?? "";
		note.hidden = note.textContent === "";
	}

	element.addEventListener("focusin", (event) => {
		if (event.target instanceof Node && thread.contains(event.target)) return;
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
	to.element.addEventListener("click", (event) => {
		if (event.detail > 0) draft.focus();
	});
	to.element.addEventListener("keydown", (event) => {
		if (event.key === "Escape" && event.target instanceof HTMLElement)
			event.target.blur();
	});
	draft.addEventListener("input", resize);
	draft.addEventListener("keydown", (event) => {
		if (event.key === "Escape") {
			draft.blur();
			return;
		}
		if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
		event.preventDefault();
		if (draft.value.trim() === "" || to.blocked() !== "") return;
		if (handlers.send(draft.value, to.value())) {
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
