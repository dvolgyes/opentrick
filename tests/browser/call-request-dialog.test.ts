import { afterEach, describe, expect, it } from "vitest";
import "../../src/ui/style.css";
import type { Switches } from "../../src/call/policy";
import { englishTranslator } from "../../src/i18n";
import type { Seat } from "../../src/protocol";
import {
	type CallRequestPlayer,
	callRequestDialog,
} from "../../src/ui/call-request";

afterEach(() => document.body.replaceChildren());

const PLAYERS: readonly CallRequestPlayer[] = [
	{ seat: "W", label: "Dan (W)", inCall: false, self: true },
	{ seat: "N", label: "Anna (N)", inCall: true, self: false },
	{
		seat: "S",
		label: "A rather long player name for a phone (S)",
		inCall: false,
		self: false,
	},
];

const NAMES = [
	"Send mic audio",
	"Hear others: receive audio",
	"Send camera video",
	"See cameras: receive video",
];

function setup() {
	const sent: Partial<Record<Seat, Switches>>[] = [];
	const dialog = callRequestDialog(englishTranslator, (requests) =>
		sent.push(requests),
	);
	document.body.append(dialog.element);
	dialog.open(PLAYERS);
	const row = (seat: Seat): HTMLTableRowElement => {
		const found = dialog.element.querySelector<HTMLTableRowElement>(
			`tr[data-seat=${seat}]`,
		);
		if (!found) throw new Error(`no row for ${seat}`);
		return found;
	};
	const join = (seat: Seat): HTMLInputElement => {
		const box = row(seat).querySelector<HTMLInputElement>(
			"input[type=checkbox]",
		);
		if (!box) throw new Error(`no checkbox for ${seat}`);
		return box;
	};
	const toggles = (seat: Seat): HTMLButtonElement[] =>
		NAMES.map((name) => {
			const node = row(seat).querySelector<HTMLButtonElement>(
				`button[aria-label="${name}"]`,
			);
			if (!node) throw new Error(`no ${name} switch for ${seat}`);
			return node;
		});
	const pressed = (seat: Seat): string[] =>
		toggles(seat).map((node) => node.getAttribute("aria-pressed") ?? "");
	const send = (): HTMLButtonElement => {
		const node = dialog.element.querySelector<HTMLButtonElement>(
			"[data-testid=call-request-send]",
		);
		if (!node) throw new Error("no Send button");
		return node;
	};
	const check = (seat: Seat, on: boolean): void => {
		join(seat).checked = on;
		join(seat).dispatchEvent(new Event("change", { bubbles: true }));
	};
	return { dialog, sent, row, join, toggles, pressed, send, check };
}

describe("call request dialog", () => {
	it("sends each selected player its own switches, and offers them again at the next request", () => {
		const { dialog, sent, row, join, toggles, pressed, send } = setup();
		expect(dialog.element.open).toBe(true);
		expect(row("W").textContent).toBe("Dan (W) · You");
		expect(row("N").textContent).toBe("Anna (N) · In call");
		expect(PLAYERS.map((player) => join(player.seat).checked)).toEqual([
			true,
			false,
			true,
		]);
		expect(pressed("S")).toEqual(["true", "true", "false", "true"]);
		expect(toggles("N").every((node) => node.disabled)).toBe(true);
		expect(toggles("S").some((node) => node.disabled)).toBe(false);

		const [, , camera] = toggles("W");
		const [mic, , , video] = toggles("S");
		camera?.click();
		mic?.click();
		video?.click();
		expect(pressed("W")).toEqual(["true", "true", "true", "true"]);
		expect(pressed("S")).toEqual(["false", "true", "false", "false"]);
		send().click();

		expect(dialog.element.open).toBe(false);
		expect(sent).toEqual([
			{
				W: {
					send: { audio: true, video: true },
					receive: { audio: true, video: true },
				},
				S: {
					send: { audio: false, video: false },
					receive: { audio: true, video: false },
				},
			},
		]);

		dialog.open(PLAYERS);
		expect(pressed("W")).toEqual(["true", "true", "true", "true"]);
		expect(pressed("S")).toEqual(["false", "true", "false", "false"]);
		expect(pressed("N")).toEqual(["true", "true", "false", "true"]);
	});

	it("enables a player's switches and Send only while a player is selected", () => {
		const { toggles, send, check } = setup();
		check("W", false);
		check("S", false);
		expect(send().disabled).toBe(true);
		expect(toggles("W").every((node) => node.disabled)).toBe(true);
		check("N", true);
		expect(send().disabled).toBe(false);
		expect(toggles("N").some((node) => node.disabled)).toBe(false);
	});

	it("fits a phone screen without scrolling sideways", () => {
		const { dialog, row } = setup();
		const box = dialog.element.getBoundingClientRect();
		expect(box.right).toBeLessThanOrEqual(window.innerWidth);
		expect(dialog.element.scrollWidth).toBeLessThanOrEqual(
			dialog.element.clientWidth,
		);
		const last = row("S").lastElementChild?.getBoundingClientRect();
		if (!last) throw new Error("the row has no cells");
		expect(last.right).toBeLessThanOrEqual(box.right);
	});
});
