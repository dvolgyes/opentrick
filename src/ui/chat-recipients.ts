import type { Translate } from "../i18n";
import type { Seat } from "../protocol";
import type { Recipient } from "./chat-model";
import { el } from "./dom";

export interface RecipientRow {
	readonly element: HTMLElement;
	render(recipients: readonly Recipient[]): void;
	/** The selected receiver; null is everyone at the table. */
	value(): Seat | null;
	/** The name of the selected receiver; empty for everyone. */
	name(): string;
	select(to: Seat | null): void;
	/** Why a message cannot go to the selected receiver now; empty when it can. */
	blocked(): string;
}

/**
 * Who gets the next message: everyone, or one player. Only the player changes the choice. When the selected
 * player can no longer get a whisper the choice stays and blocks sending, so a private text never goes to the
 * table by itself. A pointer on a choice keeps the focus in the message field, so the desktop panel stays open
 * and the phone keyboard stays up.
 */
export function recipientRow(
	t: Translate,
	group: string,
	change: () => void,
): RecipientRow {
	const choices = el("div", { className: "chat-to-choices" });
	const reason = el("p", { className: "chat-to-reason" });
	const element = el(
		"fieldset",
		{ className: "chat-to", attrs: { "data-testid": group } },
		el("legend", {}, t("To")),
		choices,
		reason,
	);

	let shown: readonly Recipient[] = [];
	let selected: Seat | null = null;
	const names = new Map<Seat, string>();
	let drawn = "";

	const forbidden = (): string => t("Partners cannot whisper during the deal.");

	function blocked(): string {
		if (selected === null) return "";
		const recipient = shown.find((item) => item.seat === selected);
		if (recipient === undefined)
			return t("{name} is not connected.", { name: names.get(selected) ?? "" });
		return recipient.allowed ? "" : forbidden();
	}

	function choice(
		value: Seat | null,
		label: string,
		enabled: boolean,
	): HTMLElement {
		const input = el("input", {
			attrs: { type: "radio", name: group, value: value ?? "" },
		});
		input.checked = value === selected;
		input.disabled = !enabled;
		return el(
			"label",
			{
				className: "chat-to-choice",
				attrs: { "data-audience": value === null ? "room" : "whisper" },
			},
			input,
			el("span", { attrs: { dir: "auto" } }, label),
		);
	}

	function draw(): void {
		const gone =
			selected !== null && !shown.some((item) => item.seat === selected)
				? [{ seat: selected, name: names.get(selected) ?? "", allowed: false }]
				: [];
		const list = [...shown, ...gone];
		element.hidden = list.length === 0;
		const stop = blocked();
		reason.textContent =
			stop !== "" || shown.every((item) => item.allowed) ? stop : forbidden();
		reason.hidden = reason.textContent === "";
		const key = JSON.stringify([list, selected]);
		if (key === drawn) return;
		drawn = key;
		const focused = element.contains(document.activeElement);
		choices.replaceChildren(
			choice(null, t("Everyone"), true),
			...list.map((item) => choice(item.seat, item.name, item.allowed)),
		);
		if (focused)
			choices.querySelector<HTMLInputElement>("input:checked")?.focus();
	}

	element.addEventListener("mousedown", (event) => {
		if (event.target instanceof Element && event.target.closest("label"))
			event.preventDefault();
	});
	element.addEventListener("change", (event) => {
		if (!(event.target instanceof HTMLInputElement)) return;
		const value = event.target.value;
		selected = shown.find((item) => item.seat === value)?.seat ?? null;
		draw();
		change();
	});

	draw();
	return {
		element,
		render(recipients) {
			shown = recipients;
			for (const item of recipients) names.set(item.seat, item.name);
			draw();
		},
		value: () => selected,
		name: () => (selected === null ? "" : (names.get(selected) ?? "")),
		select(to) {
			if (
				to !== null &&
				!shown.some((item) => item.seat === to && item.allowed)
			)
				return;
			selected = to;
			draw();
			change();
		},
		blocked,
	};
}
