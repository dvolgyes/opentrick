import type { MediaSwitches, Switches } from "../call/policy";
import type { Translate } from "../i18n";
import type { Seat } from "../protocol";
import { TOGGLES, type Toggle } from "./call-panel";
import { button, el } from "./dom";
import { icon } from "./icons";

/** A player whom the host can ask to join the call, or the host. */
export interface CallRequestPlayer {
	readonly seat: Seat;
	/** The name and the seat, for example "Anna (N)". */
	readonly label: string;
	readonly inCall: boolean;
	readonly self: boolean;
}

export interface CallRequestDialog {
	readonly element: HTMLDialogElement;
	/** Shows a row for each player; only the players outside the call start selected. */
	open(players: readonly CallRequestPlayer[]): void;
}

/** A new row starts with the mic, the speaker and video reception on, and the camera off. */
const DEFAULT: Switches = {
	send: { audio: true, video: false },
	receive: { audio: true, video: true },
};

interface Row {
	readonly seat: Seat;
	readonly join: HTMLInputElement;
	readonly element: HTMLTableRowElement;
	switches: Switches;
}

function isOn(switches: Switches, toggle: Toggle): boolean {
	return switches[toggle.way][toggle.medium];
}

function withToggle(switches: Switches, toggle: Toggle, on: boolean): Switches {
	const media: MediaSwitches = {
		...switches[toggle.way],
		[toggle.medium]: on,
	};
	return toggle.way === "send"
		? { ...switches, send: media }
		: { ...switches, receive: media };
}

/**
 * The host's dialog that asks players to join the call, each with its own switches: players in one room can send no
 * audio but show their cameras, while a remote player on a phone sends and hears audio only. A selected row with the
 * host joins the host. The dialog keeps the switches that it last sent for each seat while the page is open.
 */
export function callRequestDialog(
	t: Translate,
	send: (requests: Partial<Record<Seat, Switches>>) => void,
): CallRequestDialog {
	const chosen: Partial<Record<Seat, Switches>> = {};
	let rows: Row[] = [];
	const body = el("tbody");
	const sendButton = button(
		t("Send"),
		() => {
			const requests: Partial<Record<Seat, Switches>> = {};
			for (const row of rows) {
				chosen[row.seat] = row.switches;
				if (row.join.checked) requests[row.seat] = row.switches;
			}
			element.close();
			send(requests);
		},
		{
			className: "approval-accept",
			attrs: { "data-testid": "call-request-send" },
		},
	);
	const refresh = (): void => {
		sendButton.disabled = !rows.some((row) => row.join.checked);
	};

	function row(player: CallRequestPlayer): Row {
		const join = el("input", {
			attrs: { type: "checkbox", value: player.seat },
		});
		join.checked = !player.inCall;
		const label = player.self ? `${player.label} · ${t("You")}` : player.label;
		const element = el("tr", {
			attrs: {
				"data-seat": player.seat,
				"data-in-call": String(player.inCall),
			},
		});
		const state: Row = {
			seat: player.seat,
			join,
			element,
			switches: chosen[player.seat] ?? DEFAULT,
		};
		const toggles = TOGGLES.map((toggle) => {
			const node = el("button", {
				className: "call-toggle",
				attrs: {
					type: "button",
					title: t(toggle.name),
					"aria-label": t(toggle.name),
					"data-way": toggle.way,
					"data-medium": toggle.medium,
				},
			});
			const paint = (): void => {
				const on = isOn(state.switches, toggle);
				node.setAttribute("aria-pressed", String(on));
				node.replaceChildren(icon(toggle.icon, !on));
				node.disabled = !join.checked;
			};
			node.addEventListener("click", () => {
				state.switches = withToggle(
					state.switches,
					toggle,
					!isOn(state.switches, toggle),
				);
				paint();
			});
			paint();
			return { node, paint };
		});
		join.addEventListener("change", () => {
			for (const toggle of toggles) toggle.paint();
			refresh();
		});
		element.append(
			el(
				"th",
				{ attrs: { scope: "row" } },
				el(
					"label",
					{},
					join,
					player.inCall ? `${label} · ${t("In call")}` : label,
				),
			),
			...toggles.map((toggle) => el("td", {}, toggle.node)),
		);
		return state;
	}

	const element = el(
		"dialog",
		{
			className: "approval call-request-dialog",
			attrs: {
				"aria-labelledby": "call-request-title",
				"data-testid": "call-request-dialog",
			},
		},
		el(
			"h2",
			{ attrs: { id: "call-request-title" } },
			t("Ask to join the call"),
		),
		el(
			"p",
			{},
			t(
				"A selected player who is in the call leaves it. Each player must confirm the new call.",
			),
		),
		el(
			"table",
			{
				className: "call-request-players",
				attrs: { "data-testid": "call-request-seats" },
			},
			el(
				"thead",
				{},
				el(
					"tr",
					{},
					el("th", { attrs: { scope: "col" } }, t("Players")),
					...TOGGLES.map((toggle) =>
						el(
							"th",
							{ attrs: { scope: "col", title: t(toggle.name) } },
							icon(toggle.icon),
							el("span", { className: "visually-hidden" }, t(toggle.name)),
						),
					),
				),
			),
			body,
		),
		el(
			"ul",
			{ className: "call-request-legend" },
			...TOGGLES.map((toggle) =>
				el("li", {}, icon(toggle.icon), t(toggle.name)),
			),
		),
		el(
			"div",
			{ className: "approval-actions" },
			button(t("Cancel"), () => element.close()),
			sendButton,
		),
	);

	return {
		element,
		open(players) {
			rows = players.map(row);
			body.replaceChildren(...rows.map((entry) => entry.element));
			refresh();
			element.showModal();
		},
	};
}
