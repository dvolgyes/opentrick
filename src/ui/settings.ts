import {
	DEFAULT_PLAY_TIME_MS,
	isPlayTimeMs,
	playTimeMs,
} from "../bot/play-budget";
import {
	type BotTiming,
	botTiming,
	DEFAULT_BOT_TIMING,
	isBotTimingMs,
} from "../bot/timing";
import { POINT_SYSTEMS, type PointSystem } from "../bridge/hand-points";
import type { Layout } from "../call/device-class";
import {
	DEFAULT_VIDEO_QUALITY,
	VIDEO_QUALITIES,
	type VideoQuality,
} from "../call/media";
import {
	DEFAULT_BOT_SETUP,
	LOCAL_BIDDERS,
	type LocalBidder,
} from "../protocol";
import type { MaybeStorage } from "../session";

/**
 * The colour themes of themes.css; each has a light and a dark palette. The first one is the default, which the page
 * script of index.html also reads.
 */
export const THEMES = ["selenized", "normal", "solarized", "gruvbox"] as const;
export type Theme = (typeof THEMES)[number];

/** The palette of the theme: "auto" follows the light or dark preference of the browser. */
export const SCHEMES = ["auto", "light", "dark"] as const;
export type Scheme = (typeof SCHEMES)[number];

export const SUIT_FONT_SIZES = ["S", "M", "L", "XL", "XXL", "XXXL"] as const;
export type SuitFontSize = (typeof SUIT_FONT_SIZES)[number];

export const SUIT_COLOR_SCHEMES = [
	"standard",
	"green-blue",
	"black-yellow",
	"purple-orange",
	"blue-yellow",
	"green-orange",
	"green-yellow-blue",
	"pink-orange",
	"pink-yellow-cyan",
] as const;
export type SuitColorScheme = (typeof SUIT_COLOR_SCHEMES)[number];

export const BAIZE_STRENGTHS = ["off", "mild", "medium", "strong"] as const;
export type BaizeStrength = (typeof BAIZE_STRENGTHS)[number];

export const PAPER_STRENGTHS = ["off", "mild", "medium", "strong"] as const;
export type PaperStrength = (typeof PAPER_STRENGTHS)[number];

export const SHADOW_STRENGTHS = ["0", "1", "2", "3", "4"] as const;
export type ShadowStrength = (typeof SHADOW_STRENGTHS)[number];

/** Bot remarks in the conversation: "auto" shows them on the desktop and hides them on a phone. */
export const BOT_CHATS = ["auto", "on", "off"] as const;
export type BotChat = (typeof BOT_CHATS)[number];

/** True when this browser shows bot remarks in the given page layout; a phone held sideways is a phone. */
export function showsBotChat(choice: BotChat, layout: Layout): boolean {
	return choice === "auto" ? layout === "desktop" : choice === "on";
}

/**
 * Local preferences of one player, kept in this browser's local storage and never sent to the table.
 * The language keeps its own storage name.
 */
export interface Settings extends BotTiming {
	readonly bidder: LocalBidder;
	/** Local card-search target, separate from the minimum time between visible actions. */
	readonly playTimeMs: number;
	readonly pointSystem: PointSystem;
	/** The points of the hand next to the cards. */
	readonly cardPoints: boolean;
	readonly theme: Theme;
	readonly scheme: Scheme;
	/** Size of suit and rank notation relative to its original size (M). */
	readonly suitFontSize: SuitFontSize;
	readonly suitColors: SuitColorScheme;
	readonly baizeStrength: BaizeStrength;
	readonly paperStrength: PaperStrength;
	readonly shadowStrength: ShadowStrength;
	/** The paper texture of the desktop right panel, in the light appearance only. */
	readonly panelTexture: boolean;
	readonly bidTurnFrame: boolean;
	readonly playTurnFrame: boolean;
	readonly bidTurnText: boolean;
	readonly playTurnText: boolean;
	readonly networkQuality: boolean;
	readonly videoQuality: VideoQuality;
	/** Green bars on the tile of a player whose voice arrives without video (src/ui/voice-meter.ts). */
	readonly voicebox: boolean;
	/** The animation in place of the bot image, which moves during the bot's turn (src/ui/bot-animation.ts). */
	readonly botAnimation: boolean;
	/** On the desktop, the bidding guide covers the side panel below the auction heading during the auction. */
	readonly guidePanel: boolean;
	/** Show the button that opens the bidding guide in the bid box. */
	readonly guideButton: boolean;
	/** The bid box shows the call that the bot would make for the viewer, beside Guide (src/ui/bot-bid-hint.ts). */
	readonly botBidHint: boolean;
	/** Require a separate confirmation before sending a call. */
	readonly bidConfirmation: boolean;
	readonly overrideReducedMotion: boolean;
	/** Animate the collection of each completed trick. */
	readonly trickAnimation: boolean;
	/** Animate played cards with a locally chosen landing layout. */
	readonly cardPlayAnimation: boolean;
	readonly cardPlayDurationMs: number;
	/** Duration of the card hover animation, in milliseconds. */
	readonly cardHoverDurationMs: number;
	readonly cardPlayRotationDegrees: number;
	readonly cardPlayCenterPercent: number;
	/** How long completed cards remain on screen when collection animation is off. */
	readonly trickDisplayMs: number;
	/** Time the winning card remains highlighted before collection starts. */
	readonly trickWinnerPauseMs: number;
	/** How long an arriving table message stays on the sender's tile or in the phone bubble. */
	readonly chatDisplayMs: number;
	/** Whether this browser shows the remarks of bots; players' messages always show. */
	readonly botChat: BotChat;
	/** Advance solo practice after its result countdown. */
	readonly soloAutoAdvance: boolean;
	/** Show the next-board action on solo results. */
	readonly soloNextBoard: boolean;
	/** Hide the bid box when the viewer has no available call. */
	readonly hideBidBoxWhenWaiting: boolean;
	/** Frequent checks of the Nostr relays, for an unstable network (src/p2p/relay-check.ts). */
	readonly relayChecks: boolean;
	/** A phone or tablet in landscape gets the desktop view (src/call/device-class.ts). */
	readonly landscapeDesktop: boolean;
	/** A computer with a portrait window gets the mobile view (src/call/device-class.ts). */
	readonly portraitMobile: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
	...DEFAULT_BOT_TIMING,
	bidder: DEFAULT_BOT_SETUP.bidder,
	playTimeMs: DEFAULT_PLAY_TIME_MS,
	pointSystem: "hcp-corrected",
	cardPoints: true,
	theme: "selenized",
	scheme: "light",
	suitFontSize: "XXL",
	suitColors: "green-orange",
	baizeStrength: "medium",
	paperStrength: "medium",
	shadowStrength: "4",
	panelTexture: true,
	bidTurnFrame: true,
	playTurnFrame: true,
	bidTurnText: true,
	playTurnText: true,
	networkQuality: true,
	videoQuality: DEFAULT_VIDEO_QUALITY,
	voicebox: true,
	botAnimation: true,
	guidePanel: true,
	guideButton: false,
	botBidHint: true,
	bidConfirmation: true,
	overrideReducedMotion: false,
	trickAnimation: true,
	cardPlayAnimation: true,
	cardPlayDurationMs: 2000,
	cardHoverDurationMs: 0,
	cardPlayRotationDegrees: 10,
	cardPlayCenterPercent: 25,
	trickDisplayMs: 2000,
	trickWinnerPauseMs: 1000,
	chatDisplayMs: 3000,
	botChat: "auto",
	soloAutoAdvance: false,
	soloNextBoard: true,
	hideBidBoxWhenWaiting: true,
	relayChecks: false,
	landscapeDesktop: false,
	portraitMobile: true,
};

const PREFIX = "opentrick.settings.";
const TIMING_KEYS = {
	botCardDelayMs: "bot-card-delay-ms",
	botBidDelayMs: "bot-bid-delay-ms",
	auctionPauseMs: "auction-pause-ms",
} as const;
const FLAGS = {
	bidTurnFrame: "bid-turn-frame",
	playTurnFrame: "play-turn-frame",
	bidTurnText: "bid-turn-text",
	playTurnText: "play-turn-text",
	networkQuality: "network-quality",
	voicebox: "voicebox",
	botAnimation: "bot-animation",
	guidePanel: "guide-panel",
	guideButton: "guide-button",
	botBidHint: "bot-bid-hint",
	bidConfirmation: "bid-confirmation",
	overrideReducedMotion: "override-reduced-motion",
	trickAnimation: "trick-animation",
	cardPlayAnimation: "card-play-animation",
	soloAutoAdvance: "solo-auto-advance",
	soloNextBoard: "solo-next-board",
	hideBidBoxWhenWaiting: "hide-bid-box-when-waiting",
	relayChecks: "relay-checks",
	landscapeDesktop: "landscape-desktop",
	portraitMobile: "portrait-mobile",
	panelTexture: "panel-texture",
} as const satisfies Partial<Record<keyof Settings, string>>;

function readChoice<T extends string>(
	value: string | null | undefined,
	choices: readonly T[],
	fallback: T,
): T {
	return choices.find((choice) => choice === value) ?? fallback;
}

function readFlag(
	value: string | null | undefined,
	fallback: boolean,
): boolean {
	return value === "1" ? true : value === "0" ? false : fallback;
}

function readInteger(
	value: string | null | undefined,
	fallback: number,
	max: number,
	step = 1,
): number {
	const parsed = value?.trim() ? Number(value) : NaN;
	return Number.isInteger(parsed) &&
		parsed >= 0 &&
		parsed <= max &&
		parsed % step === 0
		? parsed
		: fallback;
}

/** A message display time: whole seconds from 1 to 60. */
function isChatDisplayMs(value: number): boolean {
	return (
		Number.isInteger(value) &&
		value >= 1000 &&
		value <= 60_000 &&
		value % 1000 === 0
	);
}

/** Existing preferences may contain fractions of a second; show and use the nearest allowed second. */
function wholeSeconds(milliseconds: number, minimum: number): number {
	return Math.max(minimum, Math.round(milliseconds / 1000) * 1000);
}

/** Stored text is untrusted: each value that is not a valid choice reads as its default. */
export function readSettings(storage: MaybeStorage): Settings {
	const read = (name: string): string | null | undefined =>
		storage?.getItem(PREFIX + name);
	// An earlier version stored "none" for no points: no system preference, so the default system without card points.
	const storedPoints = read("points");
	const storedBaize = read("baize-strength");
	const storedPaper = read("paper-strength");
	const playTimeText = read("play-time-ms");
	const storedPlayTime = playTimeText?.trim() ? Number(playTimeText) : NaN;
	const trickDisplayText = read("trick-display-ms");
	const storedTrickDisplay = trickDisplayText?.trim()
		? Number(trickDisplayText)
		: NaN;
	const trickWinnerPauseText = read("trick-winner-pause-ms");
	const storedTrickWinnerPause = trickWinnerPauseText?.trim()
		? Number(trickWinnerPauseText)
		: NaN;
	const chatDisplayText = read("chat-display-ms");
	const storedChatDisplay = chatDisplayText?.trim()
		? Number(chatDisplayText)
		: NaN;
	const timing = Object.fromEntries(
		Object.entries(TIMING_KEYS).map(([field, name]) => {
			const fallback = DEFAULT_BOT_TIMING[field as keyof BotTiming];
			const text = read(name);
			const value = text?.trim() ? Number(text) : NaN;
			return [field, isBotTimingMs(value) ? wholeSeconds(value, 0) : fallback];
		}),
	) as unknown as BotTiming;
	const flags = Object.fromEntries(
		Object.entries(FLAGS).map(([field, name]) => [
			field,
			readFlag(read(name), DEFAULT_SETTINGS[field as keyof typeof FLAGS]),
		]),
	) as Record<keyof typeof FLAGS, boolean>;
	return {
		...timing,
		bidder: readChoice(read("bidder"), LOCAL_BIDDERS, DEFAULT_SETTINGS.bidder),
		playTimeMs: isPlayTimeMs(storedPlayTime)
			? wholeSeconds(storedPlayTime, 1000)
			: DEFAULT_PLAY_TIME_MS,
		cardPlayDurationMs: readInteger(
			read("card-play-duration-ms"),
			DEFAULT_SETTINGS.cardPlayDurationMs,
			60000,
			100,
		),
		cardHoverDurationMs: readInteger(
			read("card-hover-duration-ms"),
			DEFAULT_SETTINGS.cardHoverDurationMs,
			300,
		),
		cardPlayRotationDegrees: readInteger(
			read("card-play-rotation-degrees"),
			DEFAULT_SETTINGS.cardPlayRotationDegrees,
			180,
		),
		cardPlayCenterPercent: readInteger(
			read("card-play-center-percent"),
			DEFAULT_SETTINGS.cardPlayCenterPercent,
			100,
		),
		trickDisplayMs: isBotTimingMs(storedTrickDisplay)
			? wholeSeconds(storedTrickDisplay, 0)
			: DEFAULT_SETTINGS.trickDisplayMs,
		trickWinnerPauseMs:
			isBotTimingMs(storedTrickWinnerPause) &&
			storedTrickWinnerPause <= 5000 &&
			storedTrickWinnerPause % 100 === 0
				? storedTrickWinnerPause
				: DEFAULT_SETTINGS.trickWinnerPauseMs,
		chatDisplayMs: isChatDisplayMs(storedChatDisplay)
			? storedChatDisplay
			: DEFAULT_SETTINGS.chatDisplayMs,
		pointSystem: readChoice(
			storedPoints,
			POINT_SYSTEMS,
			DEFAULT_SETTINGS.pointSystem,
		),
		cardPoints: readFlag(
			read("card-points"),
			storedPoints !== "none" && DEFAULT_SETTINGS.cardPoints,
		),
		// The earlier "theme" name held a flat theme, such as "dark"; it is not read, so the choice starts again.
		theme: readChoice(read("theme-style"), THEMES, DEFAULT_SETTINGS.theme),
		scheme: readChoice(read("scheme"), SCHEMES, DEFAULT_SETTINGS.scheme),
		suitFontSize: readChoice(
			read("suit-font-size"),
			SUIT_FONT_SIZES,
			DEFAULT_SETTINGS.suitFontSize,
		),
		suitColors: readChoice(
			read("suit-colors"),
			SUIT_COLOR_SCHEMES,
			DEFAULT_SETTINGS.suitColors,
		),
		baizeStrength: readChoice(
			storedBaize === "normal" ? "medium" : storedBaize,
			BAIZE_STRENGTHS,
			DEFAULT_SETTINGS.baizeStrength,
		),
		paperStrength: readChoice(
			storedPaper === "visible" ? "medium" : storedPaper,
			PAPER_STRENGTHS,
			DEFAULT_SETTINGS.paperStrength,
		),
		shadowStrength: readChoice(
			read("shadow-strength"),
			SHADOW_STRENGTHS,
			DEFAULT_SETTINGS.shadowStrength,
		),
		videoQuality: readChoice(
			read("video-quality"),
			VIDEO_QUALITIES,
			DEFAULT_SETTINGS.videoQuality,
		),
		botChat: readChoice(read("bot-chat"), BOT_CHATS, DEFAULT_SETTINGS.botChat),
		...flags,
	};
}

/**
 * False at the first play: this browser has not saved its settings yet. A single stored value does not count, as a
 * save stores all of them. A browser without storage cannot save them, so it is never at the first play.
 */
export function settingsSaved(storage: MaybeStorage): boolean {
	return storage === undefined || storage.getItem(`${PREFIX}bidder`) !== null;
}

/** Saves this browser's local preferences. */
export function writeSettings(storage: MaybeStorage, settings: Settings): void {
	if (!storage) throw new Error("local storage is not available");
	const budget = playTimeMs(settings.playTimeMs);
	const timing = botTiming(settings);
	if (
		!Number.isInteger(settings.cardPlayDurationMs) ||
		settings.cardPlayDurationMs < 0 ||
		settings.cardPlayDurationMs > 60000 ||
		settings.cardPlayDurationMs % 100 !== 0
	)
		throw new Error(
			"card animation duration must be from 0 to 60 seconds in tenths",
		);
	if (
		!Number.isInteger(settings.cardHoverDurationMs) ||
		settings.cardHoverDurationMs < 0 ||
		settings.cardHoverDurationMs > 300
	)
		throw new Error("card hover animation duration must be from 0 to 300 ms");
	if (
		!Number.isInteger(settings.cardPlayRotationDegrees) ||
		settings.cardPlayRotationDegrees < 0 ||
		settings.cardPlayRotationDegrees > 180
	)
		throw new Error(
			"card animation rotation deviation must be from 0 to 180 degrees",
		);
	if (
		!Number.isInteger(settings.cardPlayCenterPercent) ||
		settings.cardPlayCenterPercent < 0 ||
		settings.cardPlayCenterPercent > 100
	)
		throw new Error(
			"card animation center shift must be from 0 to 100 percent",
		);
	if (
		!isBotTimingMs(settings.trickDisplayMs) ||
		settings.trickDisplayMs % 1000 !== 0
	)
		throw new Error("trick display time must be whole seconds from 0 to 60");
	if (
		!isBotTimingMs(settings.trickWinnerPauseMs) ||
		settings.trickWinnerPauseMs > 5000 ||
		settings.trickWinnerPauseMs % 100 !== 0
	)
		throw new Error(
			"winner highlight time must be from 0 to 5 seconds in tenths",
		);
	if (!isChatDisplayMs(settings.chatDisplayMs))
		throw new Error("message display time must be whole seconds from 1 to 60");
	if (budget < 1000 || budget % 1000 !== 0)
		throw new Error("play time must be whole seconds from 1 to 60");
	for (const value of Object.values(timing))
		if (value % 1000 !== 0)
			throw new Error("bot delays must be whole seconds from 0 to 60");
	if (!LOCAL_BIDDERS.includes(settings.bidder))
		throw new Error("unknown bidding engine");
	if (!SUIT_FONT_SIZES.includes(settings.suitFontSize))
		throw new Error("unknown suit and rank font size");
	if (!SUIT_COLOR_SCHEMES.includes(settings.suitColors))
		throw new Error("unknown suit colour scheme");
	if (!BAIZE_STRENGTHS.includes(settings.baizeStrength))
		throw new Error("unknown board texture strength");
	if (!PAPER_STRENGTHS.includes(settings.paperStrength))
		throw new Error("unknown card texture strength");
	if (!SHADOW_STRENGTHS.includes(settings.shadowStrength))
		throw new Error("unknown shadow strength");
	if (!VIDEO_QUALITIES.includes(settings.videoQuality))
		throw new Error("unknown outgoing video quality");
	if (!BOT_CHATS.includes(settings.botChat))
		throw new Error("unknown bot message choice");
	const write = (name: string, value: string): void => {
		const key = PREFIX + name;
		if (storage.getItem(key) === value) return;
		storage.setItem(key, value);
		if (storage.getItem(key) !== value)
			throw new Error(`local storage did not save ${key}`);
	};
	write("play-time-ms", String(budget));
	write("card-play-duration-ms", String(settings.cardPlayDurationMs));
	write("card-hover-duration-ms", String(settings.cardHoverDurationMs));
	write("card-play-rotation-degrees", String(settings.cardPlayRotationDegrees));
	write("card-play-center-percent", String(settings.cardPlayCenterPercent));
	write("trick-display-ms", String(settings.trickDisplayMs));
	write("trick-winner-pause-ms", String(settings.trickWinnerPauseMs));
	write("chat-display-ms", String(settings.chatDisplayMs));
	write("bot-chat", settings.botChat);
	for (const [field, name] of Object.entries(TIMING_KEYS))
		write(name, String(timing[field as keyof BotTiming]));
	write("points", settings.pointSystem);
	write("card-points", settings.cardPoints ? "1" : "0");
	write("theme-style", settings.theme);
	write("scheme", settings.scheme);
	write("suit-font-size", settings.suitFontSize);
	write("suit-colors", settings.suitColors);
	write("baize-strength", settings.baizeStrength);
	write("paper-strength", settings.paperStrength);
	write("shadow-strength", settings.shadowStrength);
	write("video-quality", settings.videoQuality);
	storage.removeItem(`${PREFIX}theme`);
	for (const [field, name] of Object.entries(FLAGS))
		write(name, settings[field as keyof typeof FLAGS] ? "1" : "0");
	write("bidder", settings.bidder);
}
