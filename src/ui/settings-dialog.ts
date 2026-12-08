import { POINT_SYSTEMS, type PointSystem } from "../bridge/hand-points";
import { VIDEO_QUALITIES, type VideoQuality } from "../call/media";
import { LOCAL_BIDDERS, type LocalBidder } from "../protocol";
import type { AppDeps } from "./deps";
import { button, el } from "./dom";
import { languageSelect, saveLanguage } from "./language-control";
import { BIDDER_NAMES } from "./model";
import {
	BAIZE_STRENGTHS,
	BOT_CHATS,
	type BotChat,
	DEFAULT_SETTINGS,
	PAPER_STRENGTHS,
	readSettings,
	SCHEMES,
	type Scheme,
	type Settings,
	SHADOW_STRENGTHS,
	SUIT_COLOR_SCHEMES,
	SUIT_FONT_SIZES,
	type SuitColorScheme,
	THEMES,
	type Theme,
	writeSettings,
} from "./settings";
import { applyTheme, DARK_QUERY } from "./theme";

const POINT_SYSTEM_LABELS: Readonly<Record<PointSystem, string>> = {
	hcp: "Milton/HCP (4-3-2-1)",
	"hcp-corrected": "Corrected Milton HCP",
	vienna: "Vienna (7-5-3-1)",
	reith: "Reith (6-4-3-2-1)",
	"four-aces": "Four Aces (3-2-1-½)",
	other: "Other",
};

const SCHEME_LABELS: Readonly<Record<Scheme, string>> = {
	auto: "Automatic",
	light: "Light",
	dark: "Dark",
};

const THEME_LABELS: Readonly<Record<Theme, string>> = {
	normal: "Normal",
	solarized: "Solarized",
	selenized: "Selenized",
	gruvbox: "Gruvbox",
};

/* Clubs, diamonds, hearts, spades: text descriptions for the radio buttons. */
const SUIT_COLOR_NAMES = {
	standard: ["Black", "Red", "Red", "Black"],
	"green-blue": ["Green", "Blue", "Red", "Black"],
	"black-yellow": ["Black", "Yellow", "Red", "Green"],
	"purple-orange": ["Purple", "Orange", "Red", "Black"],
	"blue-yellow": ["Blue", "Yellow", "Red", "Black"],
	"green-orange": ["Green", "Orange", "Red", "Black"],
	"green-yellow-blue": ["Green", "Yellow", "Red", "Blue"],
	"pink-orange": ["Pink", "Orange", "Red", "Black"],
	"pink-yellow-cyan": ["Pink", "Yellow", "Orange", "Cyan"],
} as const satisfies Record<
	SuitColorScheme,
	readonly [string, string, string, string]
>;

const TURN_LABELS = {
	bidTurnFrame: "Frame the player whose turn it is to bid",
	playTurnFrame: "Frame the player whose turn it is to play",
	bidTurnText: "Show as text whose turn it is to bid",
	playTurnText: "Show as text whose turn it is to play",
	botAnimation: "Animate the bot during its turn",
} as const satisfies Partial<Record<keyof Settings, string>>;

const NETWORK_LABELS = {
	networkQuality: "Show the network quality",
	voicebox: "Show the voice box for a player without video",
} as const satisfies Partial<Record<keyof Settings, string>>;

const VIDEO_QUALITY_LABELS: Readonly<Record<VideoQuality, string>> = {
	low: "Low",
	normal: "Normal",
	high: "High",
};

const BOT_CHAT_LABELS: Readonly<Record<BotChat, string>> = {
	auto: "Automatic",
	on: "On",
	off: "Off",
};

const FLAG_LABELS = { ...TURN_LABELS, ...NETWORK_LABELS };

const BIDDING_HELP_LABELS = {
	guidePanel:
		"In the desktop view, show the bidding guide in the side panel during the auction",
	guideButton: "Show the bidding guide button in the bid box",
	botBidHint: "Show the bot's suggested call in the bid box",
	bidConfirmation: "Require confirmation before sending a bid",
	hideBidBoxWhenWaiting: "Hide the bid box when it is not your turn",
} as const satisfies Partial<Record<keyof Settings, string>>;

const ORIENTATION_LABELS = {
	landscapeDesktop: "On a phone or tablet in landscape, show the desktop view",
	portraitMobile: "On a computer with a portrait window, show the mobile view",
} as const satisfies Partial<Record<keyof Settings, string>>;

export interface SettingsDialog {
	readonly element: HTMLDialogElement;
	/** Shows the stored settings. */
	open(): void;
	refreshBidding(): void;
}

/** Local preferences; a language change reloads the page. */
export function settingsDialog(
	deps: AppDeps,
	reload: () => void,
	saved: (bidder?: LocalBidder) => void = () => {},
	bidding?: () => { readonly bidder: LocalBidder; readonly editable: boolean },
): SettingsDialog {
	const { t } = deps;
	const element = el("dialog", {
		className: "settings-dialog",
		attrs: {
			"aria-labelledby": "settings-title",
			"data-testid": "settings-dialog",
		},
	});
	const language = languageSelect(deps);
	let openedBidder = DEFAULT_SETTINGS.bidder;
	const radios = <T extends string>(
		name: string,
		legend: string,
		choices: readonly T[],
		labels: Readonly<Record<T, string>>,
		translateLabels = true,
	): { element: HTMLFieldSetElement; value(): T; set(value: T): void } => {
		const inputs = choices.map((choice) =>
			el("input", { attrs: { type: "radio", name, value: choice } }),
		);
		return {
			element: el(
				"fieldset",
				{},
				el("legend", {}, t(legend)),
				...inputs.map((input, index) =>
					el(
						"label",
						{},
						input,
						` ${translateLabels ? t(labels[choices[index] as T]) : labels[choices[index] as T]}`,
					),
				),
			),
			value: () =>
				(inputs.find((input) => input.checked)?.value ?? choices[0]) as T,
			set(value) {
				for (const input of inputs) input.checked = input.value === value;
			},
		};
	};
	const points = radios(
		"settings-points",
		"Hand point count",
		POINT_SYSTEMS,
		POINT_SYSTEM_LABELS,
	);
	const engine = radios(
		"settings-bidder",
		"Bot engine",
		LOCAL_BIDDERS,
		BIDDER_NAMES,
	);
	const timeInput = (
		label: string,
		name: string,
		minimum: number,
		maximum = 60,
		step = "1",
	) => {
		const input = el("input", {
			attrs: {
				type: "number",
				name,
				min: String(minimum),
				max: String(maximum),
				step,
				required: "",
			},
		});
		return {
			input,
			element: el("label", { className: "settings-row" }, label, input),
		};
	};
	const timing = {
		trickDisplayMs: timeInput(
			t("Show completed trick without animation (seconds)"),
			"trick-display",
			0,
		),
		trickWinnerPauseMs: timeInput(
			t("Winner highlight pause (seconds)"),
			"trick-winner-pause",
			0,
			5,
			"0.1",
		),
		chatDisplayMs: timeInput(
			t("Show an arriving message (seconds)"),
			"chat-display",
			1,
		),
		botCardDelayMs: timeInput(
			t("Minimum card time (seconds)"),
			"bot-card-delay",
			0,
		),
		botBidDelayMs: timeInput(
			t("Minimum bid time (seconds)"),
			"bot-bid-delay",
			0,
		),
		auctionPauseMs: timeInput(
			t("Pause after auction (seconds)"),
			"auction-pause",
			0,
		),
		playTimeMs: timeInput(t("Card thinking budget (seconds)"), "play-time", 1),
	};
	const cardPoints = el("input", { attrs: { type: "checkbox" } });
	const motionMode = el(
		"select",
		{
			attrs: {
				id: "settings-motion-mode",
				"aria-describedby": "settings-motion-status",
			},
		},
		el("option", { attrs: { value: "respected" } }, t("respected")),
		el("option", { attrs: { value: "override" } }, t("override")),
	);
	const videoQuality = el(
		"select",
		{ attrs: { id: "settings-video-quality" } },
		...VIDEO_QUALITIES.map((quality) =>
			el(
				"option",
				{ attrs: { value: quality } },
				t(VIDEO_QUALITY_LABELS[quality]),
			),
		),
	);
	const botChat = el(
		"select",
		{ attrs: { id: "settings-bot-chat" } },
		...BOT_CHATS.map((choice) =>
			el("option", { attrs: { value: choice } }, t(BOT_CHAT_LABELS[choice])),
		),
	);
	const cardPlayAnimation = el("input", { attrs: { type: "checkbox" } });
	const cardPlayDuration = timeInput(
		t("Played-card animation duration (seconds)"),
		"card-play-duration",
		0,
		60,
		"0.1",
	);
	const cardHoverDuration = timeInput(
		t("Card hover animation duration (ms)"),
		"card-hover-duration",
		0,
		300,
	);
	const cardPlayRotation = timeInput(
		t("Rotation deviation (degrees)"),
		"card-play-rotation",
		0,
		180,
	);
	const cardPlayCenter = timeInput(
		t("Move played cards toward the center (%)"),
		"card-play-center",
		0,
		100,
	);
	const trickAnimation = el("input", { attrs: { type: "checkbox" } });
	const soloAutoAdvance = el("input", { attrs: { type: "checkbox" } });
	const soloNextBoard = el("input", { attrs: { type: "checkbox" } });
	const biddingHelp = Object.fromEntries(
		Object.keys(BIDDING_HELP_LABELS).map((field) => [
			field,
			el("input", { attrs: { type: "checkbox" } }),
		]),
	) as Record<keyof typeof BIDDING_HELP_LABELS, HTMLInputElement>;
	points.element.append(
		el("p", {}, t("This method determines the points shown for a hand.")),
		el("label", {}, cardPoints, ` ${t("Show the points next to the cards")}`),
		el("h3", {}, t("Bidding reference")),
		el(
			"p",
			{},
			t(
				"The guide follows the selected hand point count. It is a reference, not an explanation of the bot's calls.",
			),
		),
		el(
			"label",
			{},
			biddingHelp.guidePanel,
			` ${t(BIDDING_HELP_LABELS.guidePanel)}`,
		),
	);
	const scheme = radios(
		"settings-scheme",
		"Appearance",
		SCHEMES,
		SCHEME_LABELS,
	);
	const theme = radios("settings-theme", "Theme", THEMES, THEME_LABELS);
	const baize = el("input", {
		attrs: {
			type: "range",
			min: "0",
			max: "3",
			step: "1",
			name: "settings-baize-strength",
		},
	});
	const baizeValue = el("output", {});
	const updateBaizeLabel = () => {
		const labels = ["Off", "Mild", "Medium", "Strong"] as const;
		const label = t(labels[baize.valueAsNumber] ?? "Medium");
		baizeValue.textContent = label;
		baize.setAttribute("aria-valuetext", label);
	};
	baize.addEventListener("input", updateBaizeLabel);
	const baizeControl = el(
		"fieldset",
		{},
		el("legend", {}, t("Board texture")),
		el(
			"label",
			{ className: "settings-row" },
			`${t("Texture strength")} `,
			baize,
			baizeValue,
		),
	);
	const paper = el("input", {
		attrs: {
			type: "range",
			min: "0",
			max: "3",
			step: "1",
			name: "settings-paper-strength",
		},
	});
	const paperValue = el("output", {});
	const updatePaperLabel = () => {
		const labels = ["Off", "Mild", "Medium", "Strong"] as const;
		const label = t(labels[paper.valueAsNumber] ?? "Medium");
		paperValue.textContent = label;
		paper.setAttribute("aria-valuetext", label);
	};
	paper.addEventListener("input", updatePaperLabel);
	const paperControl = el(
		"fieldset",
		{},
		el("legend", {}, t("Card texture")),
		el(
			"label",
			{ className: "settings-row" },
			`${t("Texture strength")} `,
			paper,
			paperValue,
		),
	);
	const panelTexture = el("input", { attrs: { type: "checkbox" } });
	const panelTextureControl = el(
		"fieldset",
		{},
		el("legend", {}, t("Side panel texture")),
		el(
			"label",
			{},
			panelTexture,
			` ${t("Paper texture in the light appearance")}`,
		),
	);
	const shadow = el("input", {
		attrs: {
			type: "range",
			min: "0",
			max: "4",
			step: "1",
			name: "settings-shadow-strength",
		},
	});
	const shadowValue = el("output", {});
	const updateShadowLabel = () => {
		const label = `${shadow.valueAsNumber * 25}%`;
		shadowValue.textContent = label;
		shadow.setAttribute("aria-valuetext", label);
	};
	shadow.addEventListener("input", updateShadowLabel);
	const shadowControl = el(
		"fieldset",
		{},
		el("legend", {}, t("Shadows")),
		el(
			"label",
			{ className: "settings-row" },
			`${t("Shadow intensity and distance")} `,
			shadow,
			shadowValue,
		),
	);
	const suitFontSize = radios(
		"settings-suit-font-size",
		"Suit and rank font size",
		SUIT_FONT_SIZES,
		{ S: "S", M: "M", L: "L", XL: "XL", XXL: "XXL", XXXL: "XXXL" },
		false,
	);
	const suitColorInputs = SUIT_COLOR_SCHEMES.map((choice, index) => {
		const names = SUIT_COLOR_NAMES[choice];
		const input = el("input", {
			attrs: {
				type: "radio",
				name: "settings-suit-colors",
				value: choice,
				"aria-label": t(
					"Set {number}: clubs {clubs}, diamonds {diamonds}, hearts {hearts}, spades {spades}",
					{
						number: index + 1,
						clubs: t(names[0]),
						diamonds: t(names[1]),
						hearts: t(names[2]),
						spades: t(names[3]),
					},
				),
			},
		});
		const marks = el(
			"span",
			{
				className: "suit-color-preview",
				attrs: { "data-suit-colors": choice },
			},
			...(
				[
					["C", "♣"],
					["D", "♦"],
					["H", "♥"],
					["S", "♠"],
				] as const
			).map(([suit, symbol]) =>
				el("span", { className: `strain-${suit}` }, symbol),
			),
		);
		return {
			input,
			label: el(
				"label",
				{},
				input,
				` ${t("Set {number}", { number: index + 1 })} `,
				marks,
			),
		};
	});
	const suitColors = el(
		"fieldset",
		{},
		el("legend", {}, t("Suit colours")),
		...suitColorInputs.map(({ label }) => label),
	);
	const flags = Object.fromEntries(
		Object.keys(FLAG_LABELS).map((field) => [
			field,
			el("input", { attrs: { type: "checkbox" } }),
		]),
	) as Record<keyof typeof FLAG_LABELS, HTMLInputElement>;
	const orientation = Object.fromEntries(
		Object.keys(ORIENTATION_LABELS).map((field) => [
			field,
			el("input", { attrs: { type: "checkbox" } }),
		]),
	) as Record<keyof typeof ORIENTATION_LABELS, HTMLInputElement>;
	const relayChecks = el("input", {
		attrs: { type: "checkbox", "aria-describedby": "settings-relay-checks" },
	});
	const status = el("p", { attrs: { role: "status" } });
	const save = button(t("Save settings"), () => void saveSettings());
	// The settings scroll; the status and the buttons stay below them.
	const content = el(
		"div",
		{
			className: "settings-content",
			attrs: { "data-testid": "settings-content" },
		},
		el("h2", { attrs: { id: "settings-title" } }, t("Settings")),
		el("label", { className: "settings-row" }, `${t("Language")} `, language),
		points.element,
		el(
			"fieldset",
			{},
			el("legend", {}, t("Gameplay")),
			el(
				"div",
				{ className: "settings-row" },
				el(
					"label",
					{ attrs: { for: "settings-motion-mode" } },
					`${t("Browser reduced motion request")}:`,
				),
				el(
					"span",
					{ className: "settings-motion-control" },
					motionMode,
					el(
						"span",
						{ attrs: { id: "settings-motion-status" } },
						"(",
						el(
							"span",
							{ className: "settings-motion-requested" },
							t("status: requested"),
						),
						el(
							"span",
							{ className: "settings-motion-not-requested" },
							t("status: not requested"),
						),
						")",
					),
				),
			),
			el("label", {}, cardPlayAnimation, ` ${t("Animate played cards")}`),
			cardPlayDuration.element,
			cardHoverDuration.element,
			cardPlayRotation.element,
			cardPlayCenter.element,
			el("label", {}, trickAnimation, ` ${t("Animate trick collection")}`),
			timing.trickDisplayMs.element,
			timing.trickWinnerPauseMs.element,
			timing.chatDisplayMs.element,
			el(
				"div",
				{ className: "settings-row" },
				el("label", { attrs: { for: "settings-bot-chat" } }, t("Bot messages")),
				botChat,
			),
			el(
				"label",
				{},
				soloAutoAdvance,
				` ${t("Automatically start the next board")}`,
			),
			el(
				"label",
				{},
				soloNextBoard,
				` ${t("Show Next board button in solo play")}`,
			),
			el(
				"p",
				{ className: "settings-hint" },
				t(
					"Automatic advance is required when the Next board button is hidden. Review brings the button back.",
				),
			),
		),
		el(
			"fieldset",
			{},
			el("legend", {}, t("Turn display")),
			...Object.entries(TURN_LABELS).map(([field, label]) =>
				el(
					"label",
					{},
					flags[field as keyof typeof TURN_LABELS],
					` ${t(label)}`,
				),
			),
			...(
				[
					"guideButton",
					"botBidHint",
					"bidConfirmation",
					"hideBidBoxWhenWaiting",
				] as const
			).map((field) =>
				el(
					"label",
					{},
					biddingHelp[field],
					` ${t(BIDDING_HELP_LABELS[field])}`,
				),
			),
		),
		scheme.element,
		theme.element,
		baizeControl,
		paperControl,
		panelTextureControl,
		shadowControl,
		suitFontSize.element,
		suitColors,
		el(
			"fieldset",
			{},
			el("legend", {}, t("Screen orientation")),
			...Object.entries(ORIENTATION_LABELS).map(([field, label]) =>
				el(
					"label",
					{},
					orientation[field as keyof typeof ORIENTATION_LABELS],
					` ${t(label)}`,
				),
			),
		),
		el(
			"fieldset",
			{},
			el("legend", {}, t("Network")),
			...Object.entries(NETWORK_LABELS).map(([field, label]) =>
				el(
					"label",
					{},
					flags[field as keyof typeof NETWORK_LABELS],
					` ${t(label)}`,
				),
			),
			el(
				"div",
				{ className: "settings-row" },
				el(
					"label",
					{ attrs: { for: "settings-video-quality" } },
					t("Outgoing video quality"),
				),
				videoQuality,
			),
			el("label", {}, relayChecks, ` ${t("Check the connection more often")}`),
			el(
				"p",
				{
					className: "settings-hint",
					attrs: { id: "settings-relay-checks" },
				},
				t(
					"Turn this on if your network connection is unstable, for example on a train, on weak mobile data or on Wi-Fi that drops. The page then finds a lost connection sooner, and it sends a few more messages to the public relays.",
				),
			),
		),
		engine.element,
		el(
			"fieldset",
			{},
			el("legend", {}, t("Bot timing")),
			...Object.entries(timing)
				.filter(
					([field]) =>
						field !== "trickDisplayMs" &&
						field !== "trickWinnerPauseMs" &&
						field !== "chatDisplayMs",
				)
				.map(([, control]) => control.element),
			el(
				"p",
				{ className: "settings-hint" },
				t(
					"Thinking time counts toward the minimum delay. Bot settings apply when this browser runs the bots.",
				),
			),
		),
	);
	element.append(
		content,
		el(
			"div",
			{ className: "settings-footer" },
			status,
			el(
				"div",
				{ className: "settings-actions" },
				save,
				button(t("Cancel"), () => element.close()),
			),
		),
	);
	element.addEventListener("close", () => {
		save.disabled = false;
		status.textContent = "";
	});

	function saveSettings(): void {
		for (const { input } of Object.values(timing))
			if (!input.reportValidity()) return;
		for (const { input } of [
			cardPlayDuration,
			cardHoverDuration,
			cardPlayRotation,
			cardPlayCenter,
		])
			if (!input.reportValidity()) return;
		if (!soloNextBoard.checked && !soloAutoAdvance.checked) {
			status.textContent = t(
				"Turn on automatic advance to hide the Next board button.",
			);
			soloAutoAdvance.focus();
			return;
		}
		const times = Object.fromEntries(
			Object.entries(timing).map(([field, control]) => [
				field,
				Math.round(control.input.valueAsNumber * 1000),
			]),
		) as Pick<Settings, keyof typeof timing>;
		const bidder =
			(bidding?.().editable ?? true) && engine.value() !== openedBidder
				? engine.value()
				: undefined;
		const settings: Settings = {
			...times,
			bidder: bidder ?? readSettings(deps.browser).bidder,
			pointSystem: points.value(),
			cardPoints: cardPoints.checked,
			theme: theme.value(),
			scheme: scheme.value(),
			baizeStrength: BAIZE_STRENGTHS[baize.valueAsNumber] ?? "medium",
			paperStrength: PAPER_STRENGTHS[paper.valueAsNumber] ?? "medium",
			shadowStrength: SHADOW_STRENGTHS[shadow.valueAsNumber] ?? "4",
			panelTexture: panelTexture.checked,
			suitFontSize: suitFontSize.value(),
			suitColors:
				SUIT_COLOR_SCHEMES.find(
					(choice) =>
						suitColorInputs.find(({ input }) => input.value === choice)?.input
							.checked,
				) ?? DEFAULT_SETTINGS.suitColors,
			bidTurnFrame: flags.bidTurnFrame.checked,
			playTurnFrame: flags.playTurnFrame.checked,
			bidTurnText: flags.bidTurnText.checked,
			playTurnText: flags.playTurnText.checked,
			networkQuality: flags.networkQuality.checked,
			videoQuality: videoQuality.value as VideoQuality,
			botChat: botChat.value as BotChat,
			voicebox: flags.voicebox.checked,
			botAnimation: flags.botAnimation.checked,
			guidePanel: biddingHelp.guidePanel.checked,
			guideButton: biddingHelp.guideButton.checked,
			botBidHint: biddingHelp.botBidHint.checked,
			bidConfirmation: biddingHelp.bidConfirmation.checked,
			overrideReducedMotion: motionMode.value === "override",
			cardPlayAnimation: cardPlayAnimation.checked,
			cardPlayDurationMs: Math.round(
				cardPlayDuration.input.valueAsNumber * 1000,
			),
			cardHoverDurationMs: cardHoverDuration.input.valueAsNumber,
			cardPlayRotationDegrees: cardPlayRotation.input.valueAsNumber,
			cardPlayCenterPercent: cardPlayCenter.input.valueAsNumber,
			trickAnimation: trickAnimation.checked,
			soloAutoAdvance: soloAutoAdvance.checked,
			soloNextBoard: soloNextBoard.checked,
			hideBidBoxWhenWaiting: biddingHelp.hideBidBoxWhenWaiting.checked,
			relayChecks: relayChecks.checked,
			landscapeDesktop: orientation.landscapeDesktop.checked,
			portraitMobile: orientation.portraitMobile.checked,
		};
		const languageChanged = language.value !== (deps.savedLocale ?? "auto");
		try {
			writeSettings(deps.browser, settings);
			if (languageChanged && !saveLanguage(deps, language.value))
				throw new Error("local storage did not save the language");
		} catch {
			status.textContent = t("This browser could not store the settings.");
			return;
		}
		applyTheme(
			element.ownerDocument.documentElement,
			settings.theme,
			settings.scheme,
			element.ownerDocument.defaultView?.matchMedia(DARK_QUERY).matches ??
				false,
		);
		element.ownerDocument.documentElement.dataset.suitFontSize =
			settings.suitFontSize;
		element.ownerDocument.documentElement.dataset.suitColors =
			settings.suitColors;
		element.ownerDocument.documentElement.dataset.baizeStrength =
			settings.baizeStrength;
		element.ownerDocument.documentElement.dataset.paperStrength =
			settings.paperStrength;
		element.ownerDocument.documentElement.dataset.shadowStrength =
			settings.shadowStrength;
		element.ownerDocument.documentElement.dataset.panelTexture =
			settings.panelTexture ? "on" : "off";
		element.close();
		saved(bidder);
		if (languageChanged) reload();
	}

	return {
		element,
		refreshBidding() {
			engine.element.disabled = !(bidding?.().editable ?? true);
		},
		open() {
			const settings = readSettings(deps.browser);
			for (const field of Object.keys(timing) as (keyof typeof timing)[])
				timing[field].input.value = String(settings[field] / 1000);
			const bot = bidding?.() ?? { bidder: settings.bidder, editable: true };
			openedBidder = bot.bidder;
			engine.set(openedBidder);
			engine.element.disabled = !bot.editable;
			language.value = deps.savedLocale ?? "auto";
			points.set(settings.pointSystem);
			cardPoints.checked = settings.cardPoints;
			motionMode.value = settings.overrideReducedMotion
				? "override"
				: "respected";
			cardPlayAnimation.checked = settings.cardPlayAnimation;
			cardPlayDuration.input.value = String(settings.cardPlayDurationMs / 1000);
			cardHoverDuration.input.value = String(settings.cardHoverDurationMs);
			cardPlayRotation.input.value = String(settings.cardPlayRotationDegrees);
			cardPlayCenter.input.value = String(settings.cardPlayCenterPercent);
			trickAnimation.checked = settings.trickAnimation;
			soloAutoAdvance.checked = settings.soloAutoAdvance;
			soloNextBoard.checked = settings.soloNextBoard;
			for (const field of Object.keys(
				BIDDING_HELP_LABELS,
			) as (keyof typeof BIDDING_HELP_LABELS)[])
				biddingHelp[field].checked = settings[field];
			scheme.set(settings.scheme);
			theme.set(settings.theme);
			baize.value = String(BAIZE_STRENGTHS.indexOf(settings.baizeStrength));
			updateBaizeLabel();
			paper.value = String(PAPER_STRENGTHS.indexOf(settings.paperStrength));
			updatePaperLabel();
			shadow.value = String(SHADOW_STRENGTHS.indexOf(settings.shadowStrength));
			updateShadowLabel();
			panelTexture.checked = settings.panelTexture;
			suitFontSize.set(settings.suitFontSize);
			for (const { input } of suitColorInputs)
				input.checked = input.value === settings.suitColors;
			for (const field of Object.keys(
				FLAG_LABELS,
			) as (keyof typeof FLAG_LABELS)[])
				flags[field].checked = settings[field];
			for (const field of Object.keys(
				ORIENTATION_LABELS,
			) as (keyof typeof ORIENTATION_LABELS)[])
				orientation[field].checked = settings[field];
			relayChecks.checked = settings.relayChecks;
			videoQuality.value = settings.videoQuality;
			botChat.value = settings.botChat;
			status.textContent = "";
			save.disabled = false;
			if (!element.open) element.showModal();
		},
	};
}
