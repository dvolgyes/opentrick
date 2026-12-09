import { BrowserBotAssets } from "../bot/browser-assets";
import { BrowserBidder } from "../bot/browser-bidder";
import { BrowserPlayEngine } from "../bot/browser-play";
import {
	configuredBotSeats,
	HostBotRunner,
	type HostBotSettings,
} from "../bot/host-runner";
import { BotTalk } from "../bot/talk";
import { botTiming } from "../bot/timing";
import { type Board, boardStatus } from "../bridge/engine";
import type { PointSystem } from "../bridge/hand-points";
import { mayWhisper, type Secrets, secrets } from "../bridge/whisper-rule";
import { type BuildInfo, formatBuildDate } from "../build";
import { CallController } from "../call/call";
import {
	formOf,
	isTouchDevice,
	type Layout,
	layout,
	readSignals,
	watchDeviceClass,
} from "../call/device-class";
import type { Switches } from "../call/policy";
import { createCallSignaling } from "../call/signaling";
import { CommunityCover } from "../community/cover";
import { communityGameFragment } from "../community/link";
import { communityNextBoardReady } from "../community/replacement";
import { type CommunityChannel, DISCOVERY_ROOM } from "../community/transport";
import {
	actionPayload,
	type BridgeState,
	botBidderPayload,
	claimRequestPayload,
	claimVotePayload,
	dealPayload,
	parseBridgeState,
	resetCancelPayload,
	resetRequestPayload,
	resetVotePayload,
	systemPayload,
	undoCancelPayload,
	undoRequestPayload,
	undoVotePayload,
} from "../game/bridge";
import { chatPayload, checkMessageText } from "../game/chat";
import { SEAT_GRACE_MS } from "../p2p/limits";
import { tableLink } from "../p2p/link";
import type { TableController, TableStatus } from "../p2p/table";
import type { PlayerProfiles } from "../players";
import {
	DEFAULT_BOT_SETUP,
	type JsonObject,
	type LocalBidder,
	type RoomConfig,
	SEAT_NAMES,
	SEATS,
	type Seat,
} from "../protocol";
import { AuctionPause } from "./auction-pause";
import { watchBiddingViewport } from "./bidding-viewport";
import { boardHistory } from "./board-history";
import {
	bidderQuery,
	botSeatsQuery,
	parseAutoplaySeats,
	parseRoomSetup,
	sharedQuery,
	storedBotSeats,
} from "./bookmark";
import { botBidHint, viewerBidPosition } from "./bot-bid-hint";
import { CallMemory } from "./call-memory";
import {
	type CallDisplay,
	NO_PEERS,
	type RemoteCallPresence,
} from "./call-model";
import { CallPresenceTimeout } from "./call-presence";
import { callRequestDialog } from "./call-request";
import { cameraSetup } from "./camera-setup";
import { announcer } from "./chat-bubble";
import {
	arrivals,
	chatLines,
	NOTHING_READ,
	readMark,
	recipients,
	unread,
} from "./chat-model";
import { type ChatHandlers, chatPanel } from "./chat-panel";
import { chatSheet } from "./chat-sheet";
// The Debug button is hidden for now; uncomment every "Debug button" block to restore it.
// import { debugExport, pageAddress } from "./debug-export";
import type { AppDeps, Dispose, Navigation } from "./deps";
import { button, copyButton, /* copyWhenReady, */ el } from "./dom";
import { languageControl } from "./language-control";
import {
	type Banner,
	bannerFor,
	bannerText,
	botPlays,
	callRecorded,
	callSeats,
	connectionDetail,
	draftFor,
	heldSeats,
	networkLines,
	type PendingLine,
	presentSeats,
	type RosterRow,
	recordedInCall,
	releaseText,
	roomView,
	type SummaryInput,
	storageNotice,
	submitText,
	TEXT,
	type TranscriptLine,
	vacantSeats,
} from "./model";
import { networkPanel } from "./network";
import { pageReport, type TableFacts } from "./page-report";
import { pageTitle } from "./page-title";
import { playerEditor } from "./player-editor";
import { qualityMatrix } from "./quality-matrix";
import { remoteAudio } from "./remote-audio";
import {
	readSettings,
	type Settings,
	settingsSaved,
	showsBotChat,
} from "./settings";
import { settingsDialog } from "./settings-dialog";
import { siteLocation, sitePath } from "./site-path";
import { tableSection } from "./table";
import { autoDealBoard, tableView } from "./table-model";
import type { TurnSound } from "./turn-sound";
import { voiceMeters } from "./voice-meter";

export interface RoomScreenHandlers extends Navigation {
	/** Tries to claim this seat again after it becomes available. */
	retrySeat(): void;
	/** Shared by the lobby and room so a seat-selection gesture unlocks turn alerts. */
	turnSound: TurnSound;
}

const STATE_TEXT: Readonly<Record<RosterRow["state"], string>> = {
	online: "Online",
	offline: "Offline",
	free: "Free",
};

function roomShareLink(
	pageUrl: string,
	key: string,
	players?: PlayerProfiles,
): string {
	const page = new URL(pageUrl);
	if (page.hash.startsWith("#community-game=")) {
		page.search = "";
		page.hash = communityGameFragment(key);
		return page.toString();
	}
	page.search = sharedQuery(page.search, players);
	return tableLink(page.toString(), key);
}

function replacementLink(pageUrl: string, key: string, seat: Seat): string {
	const page = new URL(pageUrl);
	page.search = "";
	page.hash = communityGameFragment(key, undefined, seat);
	return page.toString();
}

function settingsFor(
	config: RoomConfig | undefined,
	settings?: Settings,
): HostBotSettings {
	return {
		bidder: (config?.botSetup ?? DEFAULT_BOT_SETUP).bidder,
		playTimeMs: settings?.playTimeMs,
		cardPlayDurationMs: settings?.cardPlayAnimation
			? settings.cardPlayDurationMs
			: 0,
		...botTiming(settings),
	};
}

/** After these, the room stays on the screen but can no longer act. */
const TERMINAL: ReadonlySet<TableStatus> = new Set([
	"expired",
	"superseded",
	"incompatible",
]);

// Debug button: how long it waits for the players' new reports before it copies the export.
// const REPORT_WAIT_MS = 1_500;

function botsPausedStorageKey(tableId: string): string {
	return `opentrick.bots-paused.${tableId}`;
}

/**
 * The room screen of the seat that this page holds. It renders the controller's view and sends through the
 * controller; the caller owns the controller and stops it.
 */
export function showRoom(
	root: HTMLElement,
	deps: AppDeps,
	controller: TableController,
	key: string,
	seat: Seat,
	handlers: RoomScreenHandlers,
	fallbackConfig?: RoomConfig,
	autoCopy?: Promise<string>,
	initialBotSettings?: HostBotSettings,
): Dispose {
	const tableId = controller.tableId;
	let disposed = false;

	// The call is optional and separate from the game: it reads the table, and its actions never send a command.
	const initialSettings = readSettings(deps.browser);
	const deviceLayout = layout(readSignals(window), initialSettings);
	let videoQuality = initialSettings.videoQuality;
	const deviceForm = formOf(deviceLayout);
	const community =
		(controller.view().table?.config ?? fallbackConfig)?.community !==
		undefined;
	const support = community
		? {
				available: false as const,
				reason: "Calls are available in invite-only games.",
			}
		: deps.call;
	const camera = support.available
		? cameraSetup({
				devices: support.cameras,
				getUserMedia: support.getUserMedia,
				videoQuality: () => videoQuality,
				t: deps.t,
			})
		: undefined;
	const call = support.available
		? new CallController(
				{
					openSignaling: (inbox, callHandlers) =>
						createCallSignaling(controller.callTransport, inbox, callHandlers),
					getUserMedia: support.getUserMedia,
					connection: (remote) => controller.callConnection(remote),
					newSession: support.newSession,
				},
				deviceForm,
			)
		: undefined;
	call?.setVideoQuality(videoQuality);
	const memory =
		support.available && call !== undefined
			? new CallMemory({
					call,
					tableId,
					seat,
					holder: controller.holder,
					resume: deps.memory.takeReload(tableId),
					granted: (medium) =>
						support.permission(medium).then((state) => state === "granted"),
					send: (payload) => controller.send(payload).then((sent) => sent.ok),
					changed: () => renderCall(),
				})
			: undefined;
	const unsubscribeCamera = camera?.onChange(() => renderCall());
	const audio = remoteAudio(deps.t);
	const voices = voiceMeters();
	const { turnSound: turnAlert } = handlers;
	let yourTurn = false;
	let currentTurnKey: string | undefined;
	let alertedTurn: string | undefined;
	let botRunner: HostBotRunner | undefined;
	const coverPolicy = new CommunityCover();
	let coverChanging = false;
	const delegatedBotSeats = new Set<Seat>();
	/** A bot that the host chose plays this page's seat. */
	let botHoldsSeat = false;
	let noOtherHumans = false;
	const callPresence = new CallPresenceTimeout(() => {
		if (disposed) return;
		camera?.element.close();
		call?.leave();
		memory?.acted();
		render();
	});
	let botStarting = false;
	let hostAutoplayPending = false;
	let botAutoAttempted = false;
	let botRestoreStarted = false;
	let botRestorePending = false;
	let botsPaused = readBotsPaused();
	let remoteCallPresence: Partial<Record<Seat, RemoteCallPresence>> = {};
	let callPeers = NO_PEERS;
	let callVacant: ReadonlySet<Seat> = new Set();
	const botSeatOverrides = new Map<Seat, boolean>();
	let botSettings = initialBotSettings;
	let announcedLegacyBidder = false;
	/** The replicated choice takes precedence over the original room link and local preferences. */
	function sharedBotBidder(): LocalBidder {
		const view = controller.view();
		const state = view.table
			? parseBridgeState(view.table.state, tableId)
			: undefined;
		return (
			state?.botBidder ??
			fallbackConfig?.botSetup?.bidder ??
			view.table?.config.botSetup?.bidder ??
			DEFAULT_BOT_SETUP.bidder
		);
	}
	const botAssets = new BrowserBotAssets();
	botAssets.preload(sharedBotBidder());
	let playerAutoplayPending = false;
	let playerAutoplayStatus = "";
	let playerAutoplayWasEnabled = false;
	let playerAutoplayConfirmedRoster = false;
	/**
	 * The roster shown when the host answered this player's last autoplay request. The host sends rosters and answers
	 * on one ordered channel and builds each roster when it sends it, so only a later roster shows the seat after the
	 * answer.
	 */
	let playerAutoplayAnswerRoster: unknown;
	let playerAutoplayHost = "";
	let shownModel: ReturnType<typeof tableView> | undefined;
	const auctionPause = new AuctionPause();

	function tableFacts(): TableFacts | null {
		if (!shownModel) return null;
		const view = controller.view();
		return {
			seat,
			phase: shownModel.phase,
			board: shownModel.board,
			at: shownModel.at,
			yourTurn: shownModel.yourTurn,
			outbox: view.outbox.length,
			failures: view.failures.length,
			undone: view.undone.length,
		};
	}

	// Debug button: the export text.
	// function debugText(asked: number): string {
	// 	const view = controller.view();
	// 	const exported = debugExport({
	// 		exportedAt: Date.now(),
	// 		build: deps.build,
	// 		page: pageAddress(location.href),
	// 		hostSeat: seat,
	// 		host: pageReport(window, deviceForm, tableFacts()),
	// 		bots: view.roster?.bots ?? [],
	// 		reports: controller.reports(),
	// 		asked,
	// 		view,
	// 		entries: controller.entries(),
	// 	});
	// 	return JSON.stringify(exported, null, 2);
	// }

	/** The reload button's tooltip lists each seat's build; it is marked when a player's build is not the host's. */
	function showPlayerBuilds(bots: readonly Seat[]): void {
		const reports = controller.reports();
		const buildText = (build: BuildInfo): string =>
			`${formatBuildDate(build.date)} (${build.commit})`;
		reloadPlayers.title = SEATS.map((target) => {
			const report = reports.find((item) => item.seat === target);
			const text =
				target === seat
					? buildText(deps.build)
					: report
						? buildText(report.build)
						: bots.includes(target)
							? deps.t("Bot")
							: deps.t("no report");
			return `${deps.t(target)}: ${text}`;
		}).join("\n");
		reloadPlayers.dataset.outdated = String(
			reports.some((report) => report.build.commit !== deps.build.commit),
		);
	}

	controller.setReportSource(() =>
		disposed
			? undefined
			: {
					build: deps.build,
					detail: pageReport(window, deviceForm, tableFacts()),
				},
	);
	// The page fetches itself past the HTTP cache first, so the reload gets the site's latest build.
	controller.setReloadHandler(() => {
		if (disposed) return;
		deps.memory.markReload(tableId);
		void fetch(location.href, { cache: "reload" })
			.catch(() => undefined)
			.finally(() => location.reload());
	});
	// The host's call request ends this page's call at once; the new call starts only when the player confirms it.
	controller.setCallRequestHandler((switches) => {
		if (disposed) return;
		if (call?.view.requested.inCall) {
			call.leave();
			memory?.acted();
		}
		table.proposeCall(switches);
	});

	controller.setAutoplayHandler(async (targetSeat, enabled) => {
		if (!controller.view().hosting) return "failed";
		if (!enabled) {
			if (!delegatedBotSeats.has(targetSeat)) return "disabled";
			const ok = await controller.setBotSeat(targetSeat, false);
			if (!ok) return "failed";
			delegatedBotSeats.delete(targetSeat);
			botSeatOverrides.delete(targetSeat);
			botRunner?.setSeatEnabled(targetSeat, false);
			return "disabled";
		}
		botSettings ??= settingsFor(
			fallbackConfig ?? controller.view().table?.config,
			readSettings(deps.browser),
		);
		const enabledSeat = await controller.setBotSeat(targetSeat, true);
		if (!enabledSeat) return "failed";
		delegatedBotSeats.add(targetSeat);
		botSeatOverrides.delete(targetSeat);
		if (botRunner) {
			botRunner.setSeatEnabled(targetSeat, true);
			setBotsPaused(false);
			botRunner.resume();
			setBotStatus(deps.t("Autoplay uses the local bridge engine."));
			return "enabled";
		}
		setBotsPaused(false);
		const started = await startHostBots(targetSeat);
		if (!started) {
			delegatedBotSeats.delete(targetSeat);
			await controller.setBotSeat(targetSeat, false);
			return "failed";
		}
		setBotStatus(deps.t("Autoplay uses the local bridge engine."));
		return "enabled";
	});

	const you = el("p", { className: "you", attrs: { "data-testid": "you" } });
	const bannerLine = el("span", {});
	const becomeHost = button(deps.t(TEXT.becomeHost), () => controller.click(), {
		attrs: { "data-testid": "become-host" },
	});
	const bannerHint = el("span", { className: "note" });
	const bannerDetail = el("span", {
		className: "note detail",
		attrs: { "data-testid": "banner-detail" },
	});
	const retrySeat = button(deps.t("Try seat again"), handlers.retrySeat, {
		attrs: { "data-testid": "retry-seat" },
	});
	const createNew = button(deps.t("Create new game"), handlers.createNew);
	const restart = button(deps.t("Restart this game"), handlers.reload);
	const botStatus = el("p", {
		className: "bot-status",
		attrs: { role: "status", "data-testid": "bot-status" },
	});
	botStatus.hidden = true;
	const botAlert = el("p", {
		className: "bot-alert",
		attrs: {
			id: "bot-alert-message",
			role: "alert",
			"data-testid": "bot-alert",
		},
	});
	function showRoomError(text: string): void {
		if (disposed) return;
		botAlert.textContent = text;
		if (!roomErrorDialog.open) roomErrorDialog.show();
	}
	function setBotStatus(text: string, kind: "info" | "error" = "info"): void {
		botStatus.dataset.kind = kind;
		botStatus.textContent = text;
		if (kind === "error") showRoomError(text);
	}
	const settings = settingsDialog(deps, handlers.reload, applySettings, () => ({
		bidder: sharedBotBidder(),
		editable: controller.view().hosting,
	}));
	const exitDialog: HTMLDialogElement = el(
		"dialog",
		{
			className: "approval exit-dialog",
			attrs: {
				"aria-labelledby": "exit-confirm-title",
				"aria-describedby": "exit-confirm-description",
			},
		},
		el("h2", { attrs: { id: "exit-confirm-title" } }, `${deps.t("Exit")}?`),
		el(
			"p",
			{
				className: "approval-question",
				attrs: { id: "exit-confirm-description" },
			},
			deps.t("Leave this game and return to the home screen?"),
		),
		el(
			"div",
			{ className: "approval-actions" },
			button(deps.t("Cancel"), () => exitDialog.close(), {
				className: "approval-accept",
				attrs: { autofocus: "" },
			}),
			button(
				deps.t("Exit"),
				() => {
					exitDialog.close();
					handlers.home();
				},
				{ className: "approval-reject" },
			),
		),
	);
	const confirmExit = () => {
		if (!exitDialog.open) exitDialog.showModal();
	};

	function applySettings(bidder?: LocalBidder): void {
		const settings = readSettings(deps.browser);
		videoQuality = settings.videoQuality;
		call?.setVideoQuality(videoQuality);
		if (
			bidder !== undefined &&
			controller.view().hosting &&
			bidder !== sharedBotBidder()
		) {
			submit(botBidderPayload(tableId, bidder), (reason) => {
				actionError = deps.t("Not sent: {reason}", { reason });
			});
		}
		if (botSettings) {
			botAssets.preload(botSettings.bidder);
			botSettings = {
				...botSettings,
				playTimeMs: settings.playTimeMs,
				cardPlayDurationMs: settings.cardPlayAnimation
					? settings.cardPlayDurationMs
					: 0,
				...botTiming(settings),
			};
			botRunner?.updateSettings(botSettings);
			if (botRunner && !botsPaused) setBotStatus(runningBotStatus());
		}
		// A new orientation choice changes the view at once.
		deviceWatch.check();
		// The table reads the display settings when it renders, so it renders again although its view did not change.
		shownTable = undefined;
		render();
	}
	const banner = el(
		"div",
		{ className: "banner", attrs: { role: "status", "data-testid": "banner" } },
		bannerLine,
		becomeHost,
		bannerHint,
		retrySeat,
		createNew,
		restart,
		bannerDetail,
	);
	const actionNote = el("p", {
		className: "note",
		attrs: { role: "status", "data-testid": "action-note" },
	});
	const roster = el("ul", {
		className: "roster",
		attrs: { "data-testid": "roster" },
	});
	const rosterNote = el("p", { className: "note", attrs: { role: "status" } });
	const allConnected = el(
		"p",
		{ className: "note", attrs: { "data-testid": "all-connected" } },
		deps.t("All players connected"),
	);
	const transcript = el("ol", {
		className: "transcript",
		attrs: { "data-testid": "transcript" },
	});
	const pending = el("ul", {
		className: "pending",
		attrs: { "data-testid": "pending" },
	});
	const draft = el("textarea", {
		attrs: {
			rows: "2",
			"aria-label": deps.t("Message"),
			"data-testid": "draft",
		},
	});
	draft.value = draftFor(seat);
	const send = el("button", {
		attrs: { type: "submit", "data-testid": "send" },
	});
	const sendNote = el("p", { className: "note", attrs: { role: "status" } });
	const form = el("form", { className: "send" }, draft, send, sendNote);
	const network = networkPanel(deps.t);

	let sendError: string | undefined;
	let actionError: string | undefined;
	let releaseError: string | undefined;
	let confirming: Seat | undefined;
	/** The browser's answer to the persistence request (plan §4.3). */
	let persisted: boolean | undefined;
	/** The board as last rendered: an action is sent for the position the player saw. */
	let shownBoard: Board | null = null;
	/** The table, names and robot seats as last rendered: the History dialog and the call request read them. */
	let rendered:
		| { state: BridgeState; config: RoomConfig; bots: ReadonlySet<Seat> }
		| undefined;
	/** The view models as last rendered. The controller notifies every tick; equal models keep their nodes. */
	let shownRoom: string | undefined;
	let shownTable: string | undefined;
	let scoringBoard: number | undefined;
	let scoringStartedAt: number | undefined;
	let scoringTimer: number | undefined;
	let autoDealtBoard: number | undefined;
	let soloHeld = false;
	let resetRequestId: string | undefined;
	let replacementChannel: CommunityChannel | undefined;
	let replacementBroadcastAt = -Infinity;
	let onlyHostSince: number | undefined;
	let startingFreshSearch = false;

	/** Stores the command for sending; `onFail` gets the reason when this browser could not store it. */
	const submit = (
		payload: JsonObject,
		onFail: (reason: string) => void,
	): void => {
		void controller.send(payload).then((result) => {
			if (disposed) return;
			if (!result.ok) onFail(submitText(result, deps.t));
			render();
		});
	};

	const dealBoard = (board: number, onFail?: () => void): void => {
		actionError = undefined;
		submit(dealPayload(tableId, board), (reason) => {
			actionError = deps.t("Not sent: {reason}", { reason });
			onFail?.();
		});
		render();
	};
	/** The host deals the first board once all four seats are filled, again after a reset that keeps no board. */
	let firstDealSent = false;
	/** The bidding system that this page sent for its seat; sent once, so a host that rejects it gets no resend loop. */
	let sentSystem: PointSystem | undefined;

	function manageBotSeat(targetSeat: Seat, enabled: boolean): void {
		if (targetSeat === seat) {
			if (hostAutoplayPending) return;
			hostAutoplayPending = true;
			render();
		}
		void controller.setBotSeat(targetSeat, enabled).then((ok) => {
			if (targetSeat === seat) hostAutoplayPending = false;
			if (!ok) {
				setBotStatus(deps.t("The host could not change that seat."), "error");
				render();
				return;
			}
			botSeatOverrides.set(targetSeat, enabled);
			const currentView = controller.view();
			const currentBots = new Set(currentView.roster?.bots ?? []);
			if (enabled) currentBots.add(targetSeat);
			else currentBots.delete(targetSeat);
			rememberBotSeats([...currentBots]);
			if (enabled) {
				botRunner?.setSeatEnabled(targetSeat, true);
				if (botRunner) {
					setBotsPaused(false);
					botRunner.resume();
				} else {
					setBotsPaused(false);
					void startHostBots(targetSeat);
				}
			} else {
				botRunner?.setSeatEnabled(targetSeat, false);
			}
			if (botRunner)
				setBotStatus(
					botsPaused ? deps.t("Bots paused.") : runningBotStatus(),
					botsPaused ? "error" : "info",
				);
			render();
		});
	}

	/** A reload keeps the bots stopped when this host paused them or they stopped on an error. */
	function readBotsPaused(): boolean {
		try {
			return deps.browser?.getItem(botsPausedStorageKey(tableId)) === "1";
		} catch {
			return false;
		}
	}

	function setBotsPaused(paused: boolean): void {
		botsPaused = paused;
		try {
			if (paused) deps.browser?.setItem(botsPausedStorageKey(tableId), "1");
			else deps.browser?.removeItem(botsPausedStorageKey(tableId));
		} catch {
			// The pause remains in effect until this page closes if storage is unavailable.
		}
	}

	function effectiveBotSeats(): Seat[] {
		const view = controller.view();
		const config = view.table?.config ?? fallbackConfig;
		const active = new Set(
			view.roster?.bots ?? (config ? configuredBotSeats(config) : []),
		);
		for (const [targetSeat, enabled] of botSeatOverrides) {
			if (enabled) active.add(targetSeat);
			else active.delete(targetSeat);
		}
		return SEATS.filter((targetSeat) => active.has(targetSeat));
	}

	function runningBotStatus(): string {
		const count = effectiveBotSeats().length;
		return count === 0
			? deps.t("No bot seats are active.")
			: deps.t("Running {count} bot seat(s) with {engine}.", {
					count,
					engine: `Local BRL · ${sharedBotBidder()}`,
				});
	}

	function rememberBotSeats(bots: readonly Seat[]): void {
		if (community) return;
		const query = botSeatsQuery(
			location.search,
			bots,
			controller.view().roster?.autoplaySeats ?? [],
		);
		history.replaceState(
			null,
			"",
			`${location.pathname}?${query}${location.hash}`,
		);
	}

	async function restoreBotSeats(bots: readonly Seat[]): Promise<void> {
		const desired = new Set(bots);
		const autoplay = parseAutoplaySeats(location.search);
		for (const targetSeat of SEATS) {
			const current =
				controller.view().roster?.bots.includes(targetSeat) ?? false;
			if (current !== desired.has(targetSeat)) {
				const ok = await controller.setBotSeat(
					targetSeat,
					desired.has(targetSeat),
				);
				if (!ok) {
					setBotStatus(
						deps.t("The host could not restore the saved bot seats."),
						"error",
					);
					break;
				}
				botSeatOverrides.set(targetSeat, desired.has(targetSeat));
			}
			// The player of this seat asked for the bot before the reload, so the player stays at the table and can stop it.
			if (
				desired.has(targetSeat) &&
				autoplay.includes(targetSeat) &&
				controller.restoreAutoplay(targetSeat)
			)
				delegatedBotSeats.add(targetSeat);
		}
		botRestorePending = false;
		render();
	}

	/** Joins the call with `selection`; a camera in the selection opens the preview first. */
	function joinCall(selection: Switches): void {
		if (noOtherHumans) return;
		if (selection.send.video && camera?.available !== false) {
			void camera?.open().then((chosen) => {
				if (chosen === undefined || call === undefined) return;
				if (noOtherHumans) {
					if (chosen !== "cancelled") chosen.track.stop();
					return;
				}
				// Cancel joins with the other switches; without a prepared camera the call sends no video.
				if (chosen !== "cancelled") {
					call.setVideoDevice(chosen.deviceId);
					if (!call.prepareVideo(chosen.track)) {
						chosen.track.stop();
						return;
					}
				}
				call.join(selection);
				memory?.acted();
			});
			return;
		}
		const effective =
			selection.send.video && camera?.available === false
				? { ...selection, send: { ...selection.send, video: false } }
				: selection;
		call?.join(effective);
		memory?.acted();
	}

	const table = tableSection(
		{
			exit: confirmExit,
			settings: () => settings.open(),
			chat() {
				sheet.open();
				render();
			},
			async shareUrl() {
				if (navigator.share === undefined)
					throw new Error("Web Share API is unavailable");
				await navigator.share({
					url: roomShareLink(
						deps.pageUrl(),
						key,
						controller.view().table?.players,
					),
				});
			},
			act(action) {
				if (!shownBoard) return;
				actionError = undefined;
				submit(actionPayload(tableId, shownBoard, action), (reason) => {
					actionError = deps.t("Not sent: {reason}", { reason });
				});
				render();
			},
			undoRequest(board) {
				actionError = undefined;
				submit(undoRequestPayload(tableId, board), (reason) => {
					actionError = deps.t("Undo not sent: {reason}", { reason });
				});
				render();
			},
			undoVote(requestId, approve) {
				actionError = undefined;
				submit(undoVotePayload(tableId, requestId, approve), (reason) => {
					actionError = deps.t("Undo vote not sent: {reason}", { reason });
				});
				render();
			},
			undoCancel(requestId) {
				actionError = undefined;
				submit(undoCancelPayload(tableId, requestId), (reason) => {
					actionError = deps.t("Undo cancellation not sent: {reason}", {
						reason,
					});
				});
				render();
			},
			claimRequest(board, tricks) {
				actionError = undefined;
				submit(claimRequestPayload(tableId, board, tricks), (reason) => {
					actionError = deps.t("Claim not sent: {reason}", { reason });
				});
				render();
			},
			claimVote(requestId, approve) {
				actionError = undefined;
				submit(claimVotePayload(tableId, requestId, approve), (reason) => {
					actionError = deps.t("Claim decision not sent: {reason}", { reason });
				});
				render();
			},
			nextBoard() {
				const next = shownModel?.nextBoard;
				if (!next?.ready || autoDealtBoard === next.board || table.collecting())
					return;
				autoDealtBoard = next.board;
				dealBoard(next.board, () => {
					autoDealtBoard = undefined;
				});
			},
			reviewResult() {
				soloHeld = true;
				scoringStartedAt = undefined;
				shownTable = undefined;
				render();
			},
			setBotSeat(targetSeat, enabled) {
				manageBotSeat(targetSeat, enabled);
			},
			editPlayerNames() {
				players.open();
			},
			requestAutoplay(enabled) {
				playerAutoplayPending = true;
				playerAutoplayStatus = deps.t("Sending autoplay request…");
				render();
				void controller.requestAutoplay(enabled).then((status) => {
					playerAutoplayPending = false;
					if (status === "enabled") {
						playerAutoplayWasEnabled = true;
						playerAutoplayAnswerRoster = controller.view().roster;
						playerAutoplayStatus = deps.t("The host is playing your seat.");
					} else if (status === "disabled") {
						playerAutoplayWasEnabled = false;
						playerAutoplayConfirmedRoster = false;
						playerAutoplayAnswerRoster = controller.view().roster;
						playerAutoplayStatus = deps.t("Autoplay stopped.");
					} else if (status === "unavailable") {
						playerAutoplayWasEnabled = false;
						playerAutoplayStatus = deps.t(
							"Autoplay is unavailable on this host.",
						);
						showRoomError(playerAutoplayStatus);
					} else {
						playerAutoplayStatus = deps.t("Autoplay request failed.");
						showRoomError(playerAutoplayStatus);
					}
					render();
				});
			},
			call: {
				permission: support.available ? support.permission : undefined,
				join: joinCall,
				leave: () => {
					call?.leave();
					memory?.acted();
				},
				setSwitch: (way, medium, on) => {
					if (
						way === "send" &&
						medium === "video" &&
						on &&
						call?.view.requested.inCall
					) {
						if (camera?.available === false) return;
						void camera?.open().then((chosen) => {
							if (
								chosen === undefined ||
								chosen === "cancelled" ||
								call === undefined
							)
								return;
							call.setVideoDevice(chosen.deviceId);
							if (!call.prepareVideo(chosen.track)) {
								chosen.track.stop();
								return;
							}
							call.setSwitch(way, medium, true);
							memory?.acted();
						});
						return;
					}
					call?.setSwitch(way, medium, on);
					memory?.acted();
				},
				retry: (target) => call?.retry(target),
			},
		},
		undefined,
		deps.t,
		{
			pointSystem: () => readSettings(deps.browser).pointSystem,
			cardPoints: () => readSettings(deps.browser).cardPoints,
			locale: deps.locale,
			marks: () => readSettings(deps.browser),
			cardPlayAnimation: () => {
				const settings = readSettings(deps.browser);
				return settings.cardPlayAnimation && settings.cardPlayDurationMs > 0;
			},
			cardPlayDurationMs: () => readSettings(deps.browser).cardPlayDurationMs,
			cardPlayRotationDegrees: () =>
				readSettings(deps.browser).cardPlayRotationDegrees,
			cardPlayCenterPercent: () =>
				readSettings(deps.browser).cardPlayCenterPercent,
			playPresentationChanged: () =>
				botRunner?.setPlayBlocked(table.playPresentationActive()),
			trickAnimation: () => readSettings(deps.browser).trickAnimation,
			trickDisplayMs: () => readSettings(deps.browser).trickDisplayMs,
			trickWinnerPauseMs: () => readSettings(deps.browser).trickWinnerPauseMs,
			presentationDone: () => {
				shownTable = undefined;
				render();
			},
			voiceMeters: voices,
			history: () =>
				rendered
					? boardHistory(
							controller.entries(),
							rendered.state,
							rendered.config,
							rendered.bots,
						)
					: [],
		},
	);
	/** A separate local bidder: the bot runner asks its own, and one bidder answers one request at a time. */
	const botHint = botBidHint(table.showBotBid, new BrowserBidder(botAssets));

	form.addEventListener("submit", (event) => {
		event.preventDefault();
		const check = checkMessageText(draft.value);
		if (!check.ok) {
			sendError = deps.t("Not sent: {reason}.", { reason: check.reason });
			render();
			return;
		}
		const text = draft.value;
		draft.value = "";
		sendError = undefined;
		submit(chatPayload(tableId, check.text), (reason) => {
			sendError = deps.t("Not sent: {reason}", { reason });
			if (draft.value === "") draft.value = text;
		});
		render();
	});

	let chatError: string | undefined;
	let chatRead = NOTHING_READ;
	/**
	 * Which cards are hidden now, from the state this page holds at the time of the call. An unreadable state
	 * allows no whisper.
	 */
	function hidden(): Secrets | undefined {
		const held = controller.view().table;
		if (!held) return undefined;
		const state = parseBridgeState(held.state, tableId);
		if (!state) return undefined;
		return secrets(state.board ? boardStatus(state.board) : undefined);
	}
	controller.setWhisperRule((from, to) => {
		const now = hidden();
		return now !== undefined && mayWhisper(now, from, to);
	});
	const chatHandlers: ChatHandlers = {
		send(text, to) {
			const check = checkMessageText(text);
			if (!check.ok) {
				chatError = deps.t("Not sent: {reason}.", { reason: check.reason });
				render();
				return false;
			}
			chatError = undefined;
			if (to !== null) {
				const sent = controller.whisper(to, check.text);
				if (!sent.ok)
					chatError =
						sent.reason === "not-allowed"
							? deps.t("Partners cannot whisper during the deal.")
							: sent.reason === "not-connected"
								? deps.t("{name} is not connected.", {
										name: chatNames?.[to] ?? to,
									})
								: deps.t("Not sent: {reason}.", { reason: sent.reason });
				render();
				return sent.ok;
			}
			submit(chatPayload(tableId, check.text), (reason) => {
				chatError = deps.t("Not sent: {reason}", { reason });
			});
			render();
			return true;
		},
		again(id) {
			controller.whisperAgain(id);
			render();
		},
		read(mark) {
			chatRead = mark;
		},
	};
	const chat = chatPanel(deps.t, chatHandlers);
	const sheet = chatSheet(deps.t, window, chatHandlers);
	/** The slash key moves the keyboard to the composer, unless the player types in a field or a dialog is open. */
	let chatNames: Readonly<Record<Seat, string>> | undefined;
	let announced = NOTHING_READ;
	let wasReady = false;
	const said = announcer(deps.t, window, {
		durationMs: () => readSettings(deps.browser).chatDisplayMs,
		label: (from) => `${deps.t(from)} - ${chatNames?.[from] ?? ""}`,
		tile: (from, message) => table.say(from, message),
	});
	const onChatKey = (event: KeyboardEvent): void => {
		if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey)
			return;
		const target = event.target;
		if (
			target instanceof HTMLElement &&
			(target.isContentEditable ||
				target.matches("input, textarea, select") ||
				target.closest("dialog") !== null)
		)
			return;
		if (document.querySelector("dialog[open]") !== null) return;
		if (!chat.element.checkVisibility()) return;
		event.preventDefault();
		chat.focus();
	};
	document.addEventListener("keydown", onChatKey);

	const release = (target: Seat): void => {
		confirming = undefined;
		releaseError = controller.release(target)
			? undefined
			: deps.t("Release failed: no host is connected. Try again later.");
		render();
	};

	const links = el(
		"section",
		{ className: "links" },
		el(
			"p",
			{},
			deps.t(
				"Send this link to the three other players. Each one opens it and takes a seat.",
			),
		),
		el(
			"p",
			{},
			deps.t(
				"Anyone with this invitation can enter the table. Share it only with your group.",
			),
		),
		button(deps.t("Copy invitation link"), async () => {
			try {
				await navigator.clipboard.writeText(
					roomShareLink(deps.pageUrl(), key, controller.view().table?.players),
				);
			} catch {
				// This secondary link control has no status text.
			}
		}),
	);
	// A phone or tablet opens its share sheet, where the person picks the app that sends the link; a computer copies it.
	const nativeShare =
		navigator.share !== undefined && isTouchDevice(readSignals(window));
	const invitationCopied = el(
		"div",
		{
			className: "invitation-copied",
			attrs: { role: "status", "data-testid": "invitation-copied" },
		},
		deps.t("Invitation copied to clipboard. Share it with the other players."),
	);
	invitationCopied.hidden = true;
	let invitationTimer: number | undefined;
	let pendingAutoInvitation = false;
	function showInvitationCopied(): void {
		if (disposed) return;
		if (invitationTimer !== undefined) window.clearTimeout(invitationTimer);
		invitationCopied.hidden = false;
		invitationTimer = window.setTimeout(() => {
			invitationCopied.hidden = true;
			invitationTimer = undefined;
		}, 3_000);
	}
	function needsInvitation(): boolean {
		if (disposed || room.dataset.layout !== "desktop") return false;
		const view = controller.view();
		const config = view.table?.config ?? view.lobby?.config ?? fallbackConfig;
		if (!view.hosting || config === undefined) return false;
		const held = heldSeats(view.table?.seats ?? view.roster?.seats ?? []);
		return SEATS.some(
			(other) =>
				other !== seat &&
				!held.has(other) &&
				!(config.botSetup?.seats ?? []).includes(other),
		);
	}
	settings.element.addEventListener("close", () => {
		if (!pendingAutoInvitation) return;
		pendingAutoInvitation = false;
		if (needsInvitation()) showInvitationCopied();
	});
	const copyRoomLink = button(
		deps.t("Invitation URL"),
		async () => {
			const link = roomShareLink(
				deps.pageUrl(),
				key,
				controller.view().table?.players,
			);
			if (nativeShare) {
				// The share starts before the first await, while the browser still counts the tap as the person's.
				// A share that the person cancels is done too; a refused one copies the link instead.
				const done = await navigator.share({ url: link }).then(
					() => true,
					(error: unknown) =>
						error instanceof DOMException && error.name === "AbortError",
				);
				if (done) return;
			}
			try {
				await navigator.clipboard.writeText(link);
				turnAlert.beep();
				if (room.dataset.layout === "desktop") showInvitationCopied();
			} catch {
				// Clipboard failure stays silent, and does not signal success.
			}
		},
		{
			className: "sidebar-copy-link",
			attrs: { "data-testid": "copy-board-url" },
		},
	);
	if (autoCopy)
		void autoCopy.then(
			(message) => {
				if (message !== "Copied." || disposed) return;
				turnAlert.beep();
				if (!needsInvitation()) return;
				if (settings.element.open) pendingAutoInvitation = true;
				else showInvitationCopied();
			},
			() => undefined,
		);
	const debugStatus = el("p", {
		className: "note debug-status",
		attrs: { role: "status", "data-testid": "debug-status" },
	});
	// Debug button: the host asks for new reports and copies the export once they had time to arrive; the copy
	// starts in the click.
	// const debug = button(
	// 	deps.t("Debug"),
	// 	() => {
	// 		const asked = controller.requestReports();
	// 		debugStatus.textContent = deps.t("Collecting the players' reports…");
	// 		const text = new Promise<string>((resolve) => {
	// 			window.setTimeout(
	// 				() => resolve(debugText(asked)),
	// 				asked > 0 ? REPORT_WAIT_MS : 0,
	// 			);
	// 		});
	// 		void copyWhenReady(text).then((result) => {
	// 			debugStatus.textContent = deps.t(
	// 				result === "copied"
	// 					? "Debug export copied."
	// 					: result === "unavailable"
	// 						? "Clipboard access is unavailable."
	// 						: "Could not copy the debug export. Allow clipboard access and try again.",
	// 			);
	// 		});
	// 	},
	// 	{ attrs: { "data-testid": "debug-export" } },
	// );
	const reloadPlayers = button(
		deps.t("Reload players"),
		() => {
			debugStatus.textContent = deps.t("Asked {count} pages to reload.", {
				count: controller.reloadPlayers(),
			});
		},
		{ attrs: { "data-testid": "reload-players" } },
	);
	const openSettings = button(deps.t("Settings"), () => settings.open(), {
		className: "settings-button",
	});
	// Reset closes the dialog, so the host sees who must approve the reset.
	const reset = button(deps.t("Reset"), () => {
		hostControls.close();
		actionError = undefined;
		submit(resetRequestPayload(tableId), (reason) => {
			actionError = deps.t("Reset not sent: {reason}", { reason });
		});
	});
	const players = playerEditor(deps, controller, (target) =>
		manageBotSeat(target, false),
	);
	const quality = qualityMatrix(deps.t);
	const communityManagement = el("section", {
		attrs: { "data-testid": "community-management" },
	});
	const callRequest = callRequestDialog(deps.t, (requests) => {
		const own = controller.view().seat ?? seat;
		const mine = requests[own];
		if (mine && call?.view.requested.inCall !== true) joinCall(mine);
		const count = controller.requestCall(requests);
		debugStatus.textContent =
			count === 1
				? deps.t("Asked 1 player to join the call.")
				: deps.t("Asked {count} players to join the call.", { count });
	});
	/**
	 * Offers the host, while outside the call, and each other seat that no robot holds. Only the seats outside the
	 * call start selected: to end a player's call, the host selects that seat.
	 */
	function openCallRequest(): void {
		const own = controller.view().seat ?? seat;
		const label = (other: Seat): string => {
			const name = rendered?.config.names[other];
			return name ? `${name} (${deps.t(other)})` : deps.t(other);
		};
		const self =
			call?.view.requested.inCall === true
				? []
				: [{ seat: own, label: label(own), inCall: false, self: true }];
		callRequest.open([
			...self,
			...SEATS.filter(
				(other) => other !== own && !rendered?.bots.has(other),
			).map((other) => ({
				seat: other,
				label: label(other),
				inCall: remoteCallPresence[other] !== undefined,
				self: false,
			})),
		]);
	}
	const hostControls = el(
		"dialog",
		{
			className: "host-controls-dialog",
			attrs: {
				"aria-labelledby": "host-controls-title",
				"data-testid": "host-controls-dialog",
			},
		},
		el("h2", { attrs: { id: "host-controls-title" } }, deps.t("Host controls")),
		el(
			"div",
			{ className: "host-controls-actions" },
			// debug, (Debug button)
			reloadPlayers,
			reset,
			...(call
				? [
						button(deps.t("Ask to join the call"), openCallRequest, {
							attrs: { "data-testid": "call-request-open" },
						}),
					]
				: []),
			button(
				deps.t("Player names"),
				() => {
					hostControls.close();
					players.open();
				},
				{ attrs: { "data-testid": "edit-player-names" } },
			),
		),
		debugStatus,
		table.hostPlayers,
		quality.element,
		communityManagement,
		el(
			"div",
			{ className: "host-controls-close" },
			button(deps.t("Close"), () => hostControls.close()),
		),
	);
	const openHostControls = button(
		deps.t("Host controls"),
		() => hostControls.showModal(),
		{ attrs: { "data-testid": "host-controls" } },
	);
	const exit = button(deps.t("Exit"), confirmExit, {
		className: "sidebar-exit",
	});
	const retryBots = button(
		deps.t("Retry"),
		() => {
			roomErrorDialog.close();
			setBotsPaused(false);
			if (!botRunner) {
				void startHostBots().then(() => render());
				return;
			}
			botRunner.resume();
			setBotStatus(runningBotStatus());
			render();
		},
		{ attrs: { "data-testid": "retry-bots" } },
	);
	retryBots.hidden = true;
	const retryBotsShortcut = button(deps.t("Retry"), () => retryBots.click(), {
		attrs: { "data-testid": "retry-bots-shortcut" },
	});
	retryBotsShortcut.hidden = true;
	const roomErrorDialog = el(
		"dialog",
		{
			className: "approval room-error-dialog",
			attrs: { "aria-labelledby": "bot-alert-message" },
		},
		botAlert,
		el(
			"div",
			{ className: "approval-actions" },
			retryBots,
			button(deps.t("Close"), () => roomErrorDialog.close(), {
				className: "approval-accept",
			}),
		),
	);
	const botControls = el(
		"div",
		{ className: "room-control-row room-bot-controls" },
		openSettings,
		openHostControls,
		table.autoplayControl,
	);
	const resetControls = el(
		"section",
		{ className: "room-controls", attrs: { "data-testid": "room-controls" } },
		// The language picker heads the sidebar, so it scales with the room canvas.
		el(
			"div",
			{ className: "room-control-row room-header-controls" },
			languageControl(deps),
		),
		el(
			"div",
			{ className: "room-control-row room-primary-controls" },
			copyRoomLink,
			exit,
		),
		botControls,
		table.autoplayStatus,
		retryBotsShortcut,
	);
	const resetStatus = el("p", { className: "note", attrs: { role: "status" } });
	const resetApprove = button(deps.t("Approve reset"), () => {
		if (resetRequestId !== undefined)
			submit(resetVotePayload(tableId, resetRequestId, true), (reason) => {
				actionError = deps.t("Reset approval not sent: {reason}", { reason });
			});
	});
	const resetReject = button(deps.t("Reject reset"), () => {
		if (resetRequestId !== undefined)
			submit(resetVotePayload(tableId, resetRequestId, false), (reason) => {
				actionError = deps.t("Reset decision not sent: {reason}", { reason });
			});
	});
	const resetCancel = button(deps.t("Cancel reset"), () => {
		if (resetRequestId !== undefined)
			submit(resetCancelPayload(tableId, resetRequestId), (reason) => {
				actionError = deps.t("Reset cancellation not sent: {reason}", {
					reason,
				});
			});
	});
	const resetDecision = el(
		"div",
		{ className: "reset-decision", attrs: { "data-testid": "reset-decision" } },
		resetStatus,
		resetApprove,
		resetReject,
		resetCancel,
	);
	resetControls.append(resetDecision);
	table.sidebar.prepend(resetControls);
	table.sidebarEnd.append(botStatus);

	// A storage warning stays visible on every screen, so it sits in the stage, not in the extras.
	const storageNotices =
		deps.storageProblem === undefined
			? []
			: [
					el(
						"p",
						{ className: "notice" },
						storageNotice(deps.storageProblem, deps.t),
					),
				];

	// The stage holds what a player needs during play; on a compact device it fills the screen.
	// While waiting (`data-waiting="true"`) the CSS hides the sidebar and the extras.
	const room = el(
		"section",
		{ className: "room" },
		el(
			"div",
			{ className: "stage" },
			you,
			banner,
			actionNote,
			audio.hearButton,
			...storageNotices,
			table.element,
		),
		audio.element,
		el("div", { className: "table-side" }, table.sidebar, chat.element),
		said.bubble,
		sheet.element,
		// A diagnostic and test probe, not a player feature: the CSS keeps it off screen (`.room-extra`), and the
		// e2e tests use its chat and seat release controls through the DOM (tests/e2e/room.ts).
		el(
			"div",
			{ className: "room-extra" },
			el("h2", {}, deps.t("Players")),
			roster,
			rosterNote,
			allConnected,
			links,
			network.element,
			el("h2", {}, deps.t("Messages")),
			transcript,
			pending,
			form,
		),
	);
	const biddingViewport = watchBiddingViewport(room, table.element);
	// The device class sets the layout: a desktop shows the scaled Full HD room, a phone held upright the compact table,
	// and a phone held sideways the desktop table at the size of its screen, without videos.
	// The page root carries the layout too, so that only a desktop page becomes the fixed Full HD canvas.
	let pageLayout = deviceLayout;
	const setRoomLayout = (value: Layout): void => {
		pageLayout = value;
		const form = value === "compact" ? "compact" : "desktop";
		root.dataset.form = form;
		room.dataset.form = form;
		root.dataset.layout = value;
		room.dataset.layout = value;
		table.setForm(value);
		placeBotControls();
	};
	function placeBotControls(): void {
		const board = table.mobileActions.parentElement;
		if (room.dataset.form === "compact" && board && !board.hidden) {
			if (botControls.parentElement !== table.mobileActions)
				table.mobileActions.append(botControls);
		} else if (botControls.parentElement !== resetControls) {
			resetControls.insertBefore(botControls, table.autoplayStatus);
		}
	}
	setRoomLayout(deviceLayout);
	const updateRoomCanvasScale = (): void => {
		const scale = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
		root.style.setProperty("--room-canvas-scale", String(scale));
	};
	updateRoomCanvasScale();
	window.addEventListener("resize", updateRoomCanvasScale);
	const pageIsVisible = (): boolean => document.visibilityState === "visible";
	const checkTurnAlert = (): void => {
		if (
			yourTurn &&
			currentTurnKey !== undefined &&
			!pageIsVisible() &&
			alertedTurn !== currentTurnKey
		) {
			alertedTurn = currentTurnKey;
			turnAlert.beep();
		}
	};
	const onPageStateChange = (): void => {
		checkTurnAlert();
		render();
	};
	const deviceWatch = watchDeviceClass(
		window,
		() => readSettings(deps.browser),
		(value) => {
			setRoomLayout(value);
			call?.setForm(formOf(value));
		},
	);
	root.replaceChildren(room);
	root.append(
		invitationCopied,
		settings.element,
		hostControls,
		callRequest.element,
		players.element,
		exitDialog,
		roomErrorDialog,
	);
	if (camera) root.append(camera.element);
	// At the first play, the player chooses the settings before anything else; until a save, each table asks again.
	if (!settingsSaved(deps.browser)) settings.open();
	if (initialBotSettings) void startHostBots();

	async function startHostBots(requiredSeat?: Seat): Promise<boolean> {
		if (botRunner) return true;
		if (botStarting) return false;
		const view = controller.view();
		const config = view.table?.config;
		if (!config) return false;
		const configured = view.roster?.bots ?? configuredBotSeats(config);
		if (configured.length === 0 && requiredSeat === undefined) return false;
		if (!view.hosting) {
			setBotStatus(
				deps.t("Only the current host can run bots in this browser."),
				"error",
			);
			return false;
		}
		botSettings ??= settingsFor(
			fallbackConfig ?? config,
			readSettings(deps.browser),
		);
		botSettings = { ...botSettings, bidder: sharedBotBidder() };
		botStarting = true;
		botAutoAttempted = true;
		const runner = new HostBotRunner(
			controller,
			botSettings,
			() => {
				for (const delegatedSeat of delegatedBotSeats) {
					delegatedBotSeats.delete(delegatedSeat);
					botRunner?.setSeatEnabled(delegatedSeat, false);
					void controller.setBotSeat(delegatedSeat, false);
				}
				botRunner = undefined;
				setBotsPaused(true);
				setBotStatus(deps.t("The local bot failed."), "error");
				render();
			},
			new BrowserPlayEngine({ assets: botAssets }),
			new BrowserBidder(botAssets),
			new BotTalk(controller, window, Math.random),
		);
		runner.setPlayBlocked(table.playPresentationActive());
		// A reload after a pause starts the runner paused, so it restores the bot seats without playing.
		if (botsPaused) runner.pause();
		if (
			!(await runner.start(requiredSeat === undefined ? [] : [requiredSeat]))
		) {
			runner.stop();
			botStarting = false;
			setBotStatus(
				deps.t("Bots could not start. Check that this page is the ready host."),
				"error",
			);
			render();
			return false;
		}
		botStarting = false;
		botRunner = runner;
		botSettings = { ...botSettings, bidder: sharedBotBidder() };
		runner.updateSettings(botSettings);
		runner.setPlayBlocked(table.playPresentationActive());
		// A retry can run while the runner starts.
		if (!botsPaused) runner.resume();
		setBotStatus(
			botsPaused ? deps.t("Bots paused.") : runningBotStatus(),
			botsPaused ? "error" : "info",
		);
		return true;
	}

	function renderCall(): void {
		const callView = call?.view;
		const inCall = callView?.requested.inCall === true;
		callPresence.update(call?.hasOtherParticipant === true, inCall);
		const display: CallDisplay =
			noOtherHumans && !inCall
				? {
						available: false,
						reason: "No other human players are present.",
						botsOnly: true,
					}
				: callView === undefined
					? {
							available: false,
							reason: support.available ? "" : support.reason,
						}
					: {
							available: true,
							view: callView,
							rejoin: memory?.rejoin,
							cameraAvailable: camera?.available,
						};
		table.renderCall(display, remoteCallPresence, callPeers, callVacant);
		audio.render(display.available ? display.view.remotes : []);
	}

	function renderBanner(
		shown: Banner | undefined,
		summary: SummaryInput,
	): void {
		const detail = connectionDetail(shown, summary);
		bannerDetail.hidden = detail === undefined;
		bannerDetail.textContent = detail ?? "";
		banner.hidden = shown === undefined;
		banner.dataset.kind = shown?.kind ?? "";
		bannerLine.textContent =
			shown === undefined ? "" : bannerText(shown, deps.t);
		const host = shown?.kind === "waiting-for-host" ? shown.button : undefined;
		becomeHost.hidden = host === undefined;
		becomeHost.disabled = host?.enabled !== true;
		bannerHint.hidden = host?.hint === undefined;
		bannerHint.textContent = host?.hint === undefined ? "" : deps.t(host.hint);
		retrySeat.hidden = shown?.kind !== "superseded";
		createNew.hidden = shown?.kind !== "expired";
		restart.hidden =
			shown?.kind !== "expired" ||
			parseRoomSetup(new URL(deps.pageUrl()).search) === undefined;
	}

	function rosterItem(row: RosterRow): HTMLElement {
		const item = el(
			"li",
			{ attrs: { "data-seat": row.seat, "data-state": row.state } },
			el("span", { className: "dot", attrs: { "aria-hidden": "true" } }),
			el("span", { className: "label" }, row.label),
		);
		if (row.host) item.append(el("span", { className: "tag" }, deps.t("Host")));
		if (row.you) item.append(el("span", { className: "tag" }, deps.t("You")));
		item.append(
			el("span", { className: "state" }, deps.t(STATE_TEXT[row.state])),
		);
		if (community || !row.releasable) return item;
		if (confirming === row.seat) {
			item.append(
				button(deps.t("Confirm release"), () => release(row.seat), {
					attrs: { "data-testid": `confirm-release-${row.seat}` },
				}),
				button(deps.t("Cancel"), () => {
					confirming = undefined;
					render();
				}),
			);
		} else {
			item.append(
				button(
					deps.t("Release"),
					() => {
						confirming = row.seat;
						render();
					},
					{ attrs: { "data-testid": `release-${row.seat}` } },
				),
			);
		}
		return item;
	}

	function transcriptItem(line: TranscriptLine): HTMLElement {
		return el(
			"li",
			{ attrs: { "data-seq": String(line.seq) } },
			el("span", { className: "from" }, line.from),
			el("span", { className: "text" }, line.text),
			el(
				"span",
				{ className: "receipt" },
				deps.t("Received by {receivedBy} of {of}", {
					receivedBy: line.receivedBy,
					of: line.of,
				}),
			),
		);
	}

	function pendingItem(line: PendingLine): HTMLElement {
		const status =
			line.state === "sending"
				? deps.t("Sending")
				: line.state === "pending"
					? (line.reason ?? deps.t("Pending — waiting for the host"))
					: line.state === "undone"
						? deps.t(TEXT.undone)
						: deps.t("Not sent: {reason}", {
								reason: line.reason ?? deps.t("failed"),
							});
		return el(
			"li",
			{ attrs: { "data-state": line.state } },
			el("span", { className: "text" }, line.text),
			el("span", { className: "status" }, status),
		);
	}

	function render(): void {
		if (disposed) return;
		const view = controller.view();
		const liveBidder = sharedBotBidder();
		if (view.hosting && botSettings && botSettings.bidder !== liveBidder) {
			botSettings = { ...botSettings, bidder: liveBidder };
			botAssets.preload(liveBidder);
			botRunner?.updateSettings(botSettings);
			if (botRunner && !botsPaused) setBotStatus(runningBotStatus());
		}
		const communityRows = view.table?.config.community
			? view.table.seats.filter(
					(row) =>
						view.table?.config.community?.holders[row.seat] !== undefined &&
						(row.coverBoard !== undefined ||
							row.recruiting !== undefined ||
							row.communityBot === true),
				)
			: [];
		communityManagement.hidden =
			!community || !view.hosting || communityRows.length === 0;
		communityManagement.replaceChildren(
			...(communityManagement.hidden
				? []
				: [
						el("h3", {}, deps.t("Missing community players")),
						...communityRows.map((row) =>
							el(
								"p",
								{},
								`${deps.t(SEAT_NAMES[row.seat])}: `,
								button(
									deps.t(row.communityBot ? "Find player" : "Keep bot"),
									() => {
										void (async () => {
											if (row.communityBot) {
												const enabled = await controller.setCommunityBot(
													row.seat,
													false,
												);
												if (!enabled) return;
												botSeatOverrides.set(row.seat, false);
												botRunner?.setSeatEnabled(row.seat, false);
												await controller.setCommunityRecruitment(
													row.seat,
													view.table?.config.community?.recruitment?.[
														row.seat
													] ?? "online",
												);
											} else {
												if (!(await controller.setCommunityBot(row.seat, true)))
													return;
												await controller.setCommunityRecruitment(
													row.seat,
													null,
												);
												botSeatOverrides.set(row.seat, true);
												botRunner?.setSeatEnabled(row.seat, true);
												if (!botRunner) await startHostBots(row.seat);
											}
											render();
										})();
									},
									{ attrs: { "data-seat": row.seat } },
								),
								...(row.recruiting === "invited"
									? [
											copyButton(
												deps.t("Copy invitation link"),
												replacementLink(deps.pageUrl(), key, row.seat),
												`community-invitation-${row.seat}`,
											),
										]
									: []),
							),
						),
					]),
		);
		settings.refreshBidding();
		const botConfig = view.table?.config ?? fallbackConfig;
		if (!view.hosting) {
			announcedLegacyBidder = false;
			botSeatOverrides.clear();
			botRestoreStarted = false;
			botRestorePending = false;
		} else if (
			!community &&
			!botRestoreStarted &&
			fallbackConfig?.botSetup !== undefined
		) {
			botRestoreStarted = true;
			botRestorePending = true;
			void restoreBotSeats(fallbackConfig.botSetup.seats);
		}
		const activeBotSet = new Set(
			view.roster?.bots ?? (botConfig ? configuredBotSeats(botConfig) : []),
		);
		for (const [targetSeat, enabled] of botSeatOverrides) {
			if (enabled) activeBotSet.add(targetSeat);
			else activeBotSet.delete(targetSeat);
		}
		const activeBots = [...activeBotSet];
		if (
			view.roster !== null &&
			!botRestorePending &&
			(view.hosting || (view.hostSeat !== null && view.hostSeat !== seat)) &&
			(storedBotSeats(location.search)?.join("") !==
				SEATS.filter((targetSeat) => activeBotSet.has(targetSeat)).join("") ||
				parseAutoplaySeats(location.search).join(",") !==
					SEATS.filter(
						(targetSeat) =>
							activeBotSet.has(targetSeat) &&
							view.roster?.autoplaySeats.includes(targetSeat),
					).join(","))
		)
			rememberBotSeats(activeBots);
		openHostControls.hidden = !view.hosting;
		quality.update(view.qualityMatrix, new Set(view.roster?.bots ?? []));
		if (!view.hosting && hostControls.open) hostControls.close();
		if (!view.hosting && players.element.open) players.element.close();
		if (view.hosting) showPlayerBuilds(view.roster?.bots ?? []);
		if (botRunner && !view.hosting) {
			botRunner.stop();
			botRunner = undefined;
			setBotStatus(deps.t("Host changed. Bots stopped."), "error");
		}
		// While the first start runs, the runner does not exist yet, but the bots are not stopped.
		const botsStopped =
			view.hosting &&
			activeBots.length > 0 &&
			(botsPaused || (botAutoAttempted && !botStarting && !botRunner));
		retryBots.hidden = !botsStopped;
		retryBotsShortcut.hidden = !botsStopped;
		if (
			!botAutoAttempted &&
			!botRestorePending &&
			activeBots.length > 0 &&
			view.hosting
		)
			void startHostBots();
		const terminal = view.seat !== seat || TERMINAL.has(view.status);
		// A bot that the host chose plays the seat alone, and a bot sends no audio, so the page leaves the call. The
		// call stays off when the seat comes back.
		const callRoster = controller.callRoster();
		const inCallSeats = callSeats(view.hostSeat, callRoster);
		const onlyBots =
			view.roster !== null &&
			![...inCallSeats].some((participant) => participant !== seat);
		noOtherHumans = onlyBots;
		const inCall = call?.view.requested.inCall === true;
		const botAlone = botPlays(view.roster, seat);
		const state =
			view.table === null
				? undefined
				: (parseBridgeState(view.table.state, tableId) ?? null);
		if (
			view.hosting &&
			state &&
			state.botBidder === undefined &&
			!announcedLegacyBidder
		) {
			announcedLegacyBidder = true;
			submit(botBidderPayload(tableId, liveBidder), (reason) => {
				actionError = deps.t("Not sent: {reason}", { reason });
			});
		}
		if (view.hosting && state?.botBidder !== undefined) {
			const query = bidderQuery(location.search, state.botBidder);
			if (query !== location.search.replace(/^\?/, ""))
				history.replaceState(
					null,
					"",
					`${location.pathname}?${query}${location.hash}`,
				);
		}
		const callRecords = recordedInCall(
			state?.media ?? {},
			callRoster,
			inCallSeats,
		);
		const snapshot = {
			...controller.callSnapshot(),
			expected: new Set(
				SEATS.filter(
					(targetSeat) =>
						targetSeat !== seat && callRecords[targetSeat] !== undefined,
				),
			),
		};
		call?.update(
			botAlone || (onlyBots && !inCall)
				? { ...snapshot, self: null }
				: snapshot,
		);
		if (botAlone !== botHoldsSeat) {
			botHoldsSeat = botAlone;
			if (!botAlone) memory?.seatReturned();
		}
		renderBanner(bannerFor(view), {
			network: view.network,
			peers: view.peers,
			publicAddress: view.publicAddress,
			t: deps.t,
		});
		actionNote.textContent = actionError ?? "";
		actionNote.hidden = actionError === undefined;
		allConnected.hidden = !view.allConnected;
		rosterNote.textContent =
			releaseError ??
			(view.release?.ok === false
				? deps.t("Release failed: {reason}", {
						reason: releaseText(view.release.code, deps.t),
					})
				: "");
		network.render(
			networkLines({
				network: view.network,
				peers: view.peers,
				publicAddress: view.publicAddress,
				persistent: view.persistent,
				persisted,
				t: deps.t,
			}),
		);
		send.disabled = terminal;
		draft.disabled = terminal;
		// A new visitor learns the config from the host's lobby, or from the first copy of the table.
		const config = view.table?.config ?? view.lobby?.config ?? fallbackConfig;
		if (config === undefined) {
			root.dataset.screen = "table";
			root.dataset.waiting = "true";
			you.hidden = false;
			you.textContent = deps.t(TEXT.connecting);
			send.textContent = deps.t(TEXT.send);
			sendNote.textContent = sendError ?? "";
			return;
		}
		const solo =
			siteLocation(location.pathname).page === "solo" &&
			!config.community &&
			config.botSetup?.seats.length === 3 &&
			!config.botSetup.seats.includes(seat);
		const present = presentSeats(view.hostSeat, view.roster);
		copyRoomLink.hidden = false;
		const model = roomView({
			config,
			seat,
			terminal,
			ready: view.ready,
			held: heldSeats(view.table?.seats ?? view.roster?.seats ?? []),
			online: present,
			hostSeat: view.hostSeat,
			acked: Object.fromEntries(
				(view.roster?.seats ?? []).map((row) => [row.seat, row.acked]),
			),
			entries: controller.entries(),
			outbox: view.outbox,
			failures: view.failures,
			undone: view.undone,
		});
		// The table shows the viewer's seat in the layout, so no "You are …" line is needed here.
		you.hidden = true;
		const roomKey = JSON.stringify([model, confirming]);
		if (roomKey !== shownRoom) {
			shownRoom = roomKey;
			roster.replaceChildren(...model.roster.map(rosterItem));
			transcript.replaceChildren(...model.transcript.map(transcriptItem));
			pending.replaceChildren(...model.pending.map(pendingItem));
		}
		const bots = showsBotChat(readSettings(deps.browser).botChat, pageLayout);
		const lines = chatLines(
			{
				seat,
				names: config.names,
				entries: controller.entries(),
				pending: model.pending,
			},
			controller.whispers(),
		).filter((line) => bots || line.bot !== true);
		const now = hidden();
		const to = recipients(
			seat,
			config.names,
			(other) => controller.whisperable(other),
			(other) => now !== undefined && mayWhisper(now, seat, other),
		);
		chatNames = config.names;
		if (
			view.ready &&
			wasReady &&
			chat.element.dataset.expanded !== "true" &&
			!sheet.element.open &&
			!document.hidden
		)
			said.announce(arrivals(lines, seat, announced));
		wasReady = view.ready;
		announced = readMark(lines);
		const note =
			chatError === undefined && model.send.hint === undefined
				? {}
				: { note: chatError ?? deps.t(model.send.hint ?? "") };
		chat.render({ seat, lines, mark: chatRead, recipients: to, ...note });
		sheet.render({ seat, lines, mark: chatRead, recipients: to, ...note });
		const fresh = unread(lines, seat, chatRead);
		table.unread(fresh.count, (fresh.latest?.to ?? null) !== null);
		memory?.update({
			records: state?.media,
			outbox: view.outbox.map((item) => item.payload),
		});
		remoteCallPresence = {};
		for (const targetSeat of SEATS) {
			const record = callRecords[targetSeat];
			if (record === undefined) continue;
			remoteCallPresence[targetSeat] = {
				sendsAudio: record.prefs.send.audio,
				sendsVideo: record.prefs.send.video,
			};
		}
		const others = (seats: Iterable<Seat>): ReadonlySet<Seat> =>
			new Set([...seats].filter((other) => other !== seat));
		callPeers = {
			present: others(snapshot.expected),
			recorded: others([
				...snapshot.expected,
				...callRecorded(state?.media ?? {}, callRoster),
			]),
		};
		callVacant = vacantSeats(
			callRoster,
			heldSeats(view.table?.seats ?? view.roster?.seats ?? []),
		);
		// The other players see this player's bidding system below the name.
		const ownSystem = readSettings(deps.browser).pointSystem;
		if (
			state &&
			!terminal &&
			(state.systems[seat] !== ownSystem ||
				state.systemHolders?.[seat] !== controller.holder) &&
			sentSystem !== ownSystem
		) {
			sentSystem = ownSystem;
			submit(systemPayload(tableId, ownSystem), () => undefined);
		}
		renderCall();
		shownBoard = state?.board ?? null;
		const pendingReset = state?.reset ?? null;
		resetRequestId = pendingReset?.id;
		reset.disabled = terminal || pendingReset !== null;
		resetDecision.hidden = pendingReset === null;
		resetApprove.hidden =
			pendingReset === null ||
			pendingReset.requester === seat ||
			!pendingReset.required.includes(seat) ||
			pendingReset.approved.includes(seat);
		resetReject.hidden = resetApprove.hidden;
		resetCancel.hidden = pendingReset?.requester !== seat;
		if (pendingReset) {
			const requester = `${config.names[pendingReset.requester]} (${deps.t(pendingReset.requester)})`;
			const waitingFor = pendingReset.required
				.filter((player) => !pendingReset.approved.includes(player))
				.map((player) => `${config.names[player]} (${deps.t(player)})`);
			resetStatus.textContent =
				pendingReset.requester === seat
					? deps.t("Waiting for {players} to approve the reset.", {
							players: waitingFor.join(", "),
						})
					: deps.t("{requester} asks to reset the game.", { requester });
		}
		const completedBoard =
			state?.board &&
			(state.claimResult !== null ||
				boardStatus(state.board).phase === "complete")
				? state.board.number
				: undefined;
		if (completedBoard !== scoringBoard) {
			if (scoringTimer !== undefined) window.clearInterval(scoringTimer);
			scoringBoard = completedBoard;
			soloHeld = false;
			scoringStartedAt =
				completedBoard === undefined
					? undefined
					: solo
						? undefined
						: (view.table?.lastActivityAt ?? Date.now());
			autoDealtBoard = undefined;
			scoringTimer =
				completedBoard === undefined
					? undefined
					: window.setInterval(render, 1000);
		}
		const scoringCountdown =
			scoringStartedAt === undefined
				? 10
				: Math.max(
						0,
						Math.ceil((scoringStartedAt + 10_000 - Date.now()) / 1000),
					);
		rendered = state ? { state, config, bots: new Set(activeBots) } : undefined;
		let tableModel = tableView({
			config,
			seat,
			state,
			terminal,
			present,
			roster: model.roster,
			bots: new Set(activeBots),
			autoplaySeats: new Set(view.roster?.autoplaySeats ?? []),
			referenceSystem: readSettings(deps.browser).pointSystem,
			holders: Object.fromEntries(
				(view.table?.seats ?? []).flatMap((row) =>
					row.holder === null ? [] : [[row.seat, row.holder]],
				),
			),
			hostSeat: view.hostSeat,
			scoringCountdown,
			auctionPauseSeconds: auctionPause.remaining(
				state?.board,
				readSettings(deps.browser).auctionPauseMs,
				performance.now(),
			),
			outbox: view.outbox,
			failures: view.failures,
			undone: view.undone,
			roundTrips: view.roundTrips,
			qualityPeers: new Set(
				view.peers.flatMap((peer) => (peer.seat === null ? [] : [peer.seat])),
			),
			t: deps.t,
		});
		if (solo && tableModel.scoring) {
			const settings = readSettings(deps.browser);
			const automatic = settings.soloAutoAdvance && !soloHeld;
			tableModel = {
				...tableModel,
				scoring: {
					...tableModel.scoring,
					solo: {
						ready: tableModel.nextBoard?.ready ?? false,
						reviewing: !automatic,
						showNext: settings.soloNextBoard || !automatic,
					},
				},
			};
		}
		if (config.community && tableModel.nextBoard) {
			const onlineCommunitySeats = new Set<Seat>(
				view.roster?.peers.map((peer) => peer.seat) ?? [],
			);
			if (view.seat !== null) onlineCommunitySeats.add(view.seat);
			const absent = SEATS.filter(
				(target) =>
					config.community?.holders[target] !== undefined &&
					!onlineCommunitySeats.has(target) &&
					view.table?.seats.find((row) => row.seat === target)?.communityBot !==
						true,
			);
			if (absent.length > 0)
				tableModel = {
					...tableModel,
					...(tableModel.phase === "complete" &&
					(tableModel.scoring?.countdown ?? 0) === 0
						? {
								waiting: deps.t("Waiting for {players} to come back", {
									players: absent
										.map((target) => deps.t(SEAT_NAMES[target]))
										.join(", "),
								}),
							}
						: {}),
					nextBoard: {
						...tableModel.nextBoard,
						ready:
							tableModel.nextBoard.ready &&
							communityNextBoardReady(
								config,
								view.table?.seats ?? [],
								onlineCommunitySeats,
							),
					},
				};
		}
		shownModel = tableModel;
		table.setBotControls(
			view.hosting && !botRestorePending && !community,
			activeBots,
			botsStopped,
			hostAutoplayPending,
		);
		if (!view.hosting) delegatedBotSeats.clear();
		const rosterHost = JSON.stringify(view.roster?.auth ?? null);
		if (rosterHost !== playerAutoplayHost) {
			playerAutoplayHost = rosterHost;
			playerAutoplayWasEnabled = false;
			playerAutoplayConfirmedRoster = false;
			playerAutoplayAnswerRoster = undefined;
		}
		const rosterAutoplay = view.roster?.bots.includes(seat) ?? false;
		if (
			view.roster !== playerAutoplayAnswerRoster &&
			(rosterAutoplay || playerAutoplayWasEnabled)
		)
			playerAutoplayConfirmedRoster = true;
		if (playerAutoplayConfirmedRoster && !rosterAutoplay) {
			playerAutoplayConfirmedRoster = false;
			playerAutoplayWasEnabled = false;
			playerAutoplayStatus = deps.t("Autoplay stopped by the host.");
		}
		table.setPlayerAutoplay(
			!community && !view.hosting && view.roster?.autoplay === true,
			playerAutoplayWasEnabled || rosterAutoplay,
			playerAutoplayPending,
			playerAutoplayStatus,
		);
		yourTurn = tableModel.yourTurn;
		currentTurnKey = yourTurn
			? `${tableModel.board}:${tableModel.at}:${seat}`
			: undefined;
		document.title = pageTitle(deps.t, {
			name: config.names[seat],
			seat,
			turn: yourTurn,
			host: view.hosting,
			bot: activeBots.includes(seat),
		});
		checkTurnAlert();
		// The lobby uses the table layout, so it looks like the game; only the sidebar is hidden while waiting.
		root.dataset.screen = "table";
		root.dataset.waiting = String(tableModel.phase === "waiting");
		const tableKey = JSON.stringify(
			tableModel.scoring
				? {
						...tableModel,
						scoring: { ...tableModel.scoring, countdown: undefined },
					}
				: tableModel,
		);
		if (tableKey !== shownTable) {
			shownTable = tableKey;
			table.render(tableModel);
			placeBotControls();
			biddingViewport.update();
			if (tableModel.board !== 0) firstDealSent = false;
			const first = tableModel.nextBoard;
			if (
				view.hosting &&
				first?.board === 1 &&
				first.ready &&
				!firstDealSent &&
				!coverChanging
			) {
				firstDealSent = true;
				dealBoard(1);
			}
		}
		if (
			solo &&
			completedBoard !== undefined &&
			readSettings(deps.browser).soloAutoAdvance &&
			!soloHeld &&
			!table.collecting() &&
			scoringStartedAt === undefined
		)
			scoringStartedAt = Date.now();
		table.setCountdown(
			solo &&
				(soloHeld ||
					!readSettings(deps.browser).soloAutoAdvance ||
					table.collecting())
				? undefined
				: tableModel.scoring?.countdown,
		);
		// Only a viewer who calls for themselves gets the hint; the model downloads at the first request.
		botHint.update(
			readSettings(deps.browser).botBidHint && !activeBots.includes(seat)
				? viewerBidPosition(state?.board, seat)
				: undefined,
			sharedBotBidder(),
		);
		// Restore a returned human before a completed board can advance.
		void updateCommunityCover();
		const boardToDeal = autoDealBoard(
			view.hosting &&
				(!solo ||
					(!soloHeld &&
						readSettings(deps.browser).soloAutoAdvance &&
						!table.collecting())),
			tableModel.board,
			tableModel.scoring?.countdown,
			tableModel.nextBoard,
			autoDealtBoard,
		);
		if (boardToDeal !== undefined && !coverChanging) {
			autoDealtBoard = boardToDeal;
			dealBoard(boardToDeal, () => {
				autoDealtBoard = undefined;
			});
		}
		send.textContent = deps.t(model.send.label);
		send.disabled = !model.send.enabled;
		sendNote.textContent =
			sendError ??
			(model.send.hint === undefined ? "" : deps.t(model.send.hint));
	}

	async function updateCommunityCover(): Promise<void> {
		if (disposed || coverChanging || !community) return;
		const view = controller.view();
		if (!view.hosting || !view.ready || !view.table?.config.community) {
			coverPolicy.reset();
			return;
		}
		const state = parseBridgeState(view.table.state, tableId);
		if (!state?.board) return;
		const online = new Set<Seat>(
			view.roster?.peers.map((peer) => peer.seat) ?? [],
		);
		if (view.seat !== null) online.add(view.seat);
		const changes = coverPolicy.changes({
			now: deps.clock.monotonic(),
			board: state.board.number,
			complete:
				boardStatus(state.board).phase === "complete" ||
				state.claimResult !== null,
			humans: SEATS.filter(
				(seat) => view.table?.config.community?.holders[seat] !== undefined,
			),
			online,
			seats: view.table.seats,
			permanentBots: new Set(
				view.table.seats.flatMap((row) => (row.communityBot ? [row.seat] : [])),
			),
			recruitment: view.table.config.community.recruitment,
		});
		if (changes.length === 0) return;
		coverChanging = true;
		try {
			for (const change of changes) {
				if (change.board === null)
					botRunner?.setSeatEnabled(change.seat, false);
				if (!(await controller.setCommunityCover(change.seat, change.board)))
					continue;
				if (change.recruitment !== undefined)
					await controller.setCommunityRecruitment(
						change.seat,
						change.recruitment,
					);
				const enabled =
					change.board !== null ||
					view.table.seats.find((row) => row.seat === change.seat)
						?.communityBot === true;
				botSeatOverrides.set(change.seat, enabled);
				botRunner?.setSeatEnabled(change.seat, enabled);
				if (enabled && !botRunner) await startHostBots(change.seat);
			}
		} finally {
			coverChanging = false;
		}
		render();
	}
	function updateCommunityDiscovery(): void {
		if (disposed || !community) return;
		const view = controller.view();
		const table = view.table;
		const config = table?.config;
		const state = table ? parseBridgeState(table.state, tableId) : undefined;
		if (
			!view.hosting ||
			!view.ready ||
			!table ||
			!config?.community ||
			!state?.board
		) {
			if (replacementChannel) void replacementChannel.leave();
			replacementChannel = undefined;
			return;
		}
		const candidates = table.seats
			.filter(
				(row) =>
					config.community?.holders[row.seat] !== undefined &&
					row.recruiting === "online" &&
					!row.communityBot &&
					view.seat !== row.seat &&
					!view.roster?.peers.some(
						(peer) => peer.seat === row.seat && peer.gen === row.gen,
					),
			)
			.slice(0, 1);
		if (candidates.length === 0) {
			if (replacementChannel) void replacementChannel.leave();
			replacementChannel = undefined;
			return;
		}
		const board = boardStatus(state.board);
		const humanSeats = SEATS.filter(
			(target) => config.community?.holders[target] !== undefined,
		);
		const onlineHumans = new Set(
			view.roster?.peers.map((peer) => peer.seat) ?? [],
		);
		if (view.seat !== null) onlineHumans.add(view.seat);
		const others = humanSeats.filter((target) => target !== view.seat);
		if (
			others.length > 0 &&
			others.every((target) => !onlineHumans.has(target))
		) {
			onlyHostSince ??= deps.clock.monotonic();
			if (
				!startingFreshSearch &&
				deps.clock.monotonic() - onlyHostSince >= SEAT_GRACE_MS &&
				(board.phase === "complete" || state.claimResult !== null)
			) {
				startingFreshSearch = true;
				location.assign(`${sitePath(location.pathname, "join")}/`);
				return;
			}
		} else onlyHostSince = undefined;
		const inReplacementWindow =
			board.phase === "complete" ||
			state.claimResult !== null ||
			(board.phase === "play" && board.tricks.length >= 12);
		if (!inReplacementWindow) return;
		if (!replacementChannel) {
			const discovery = deps.discovery;
			if (!discovery) return;
			discovery.start();
			replacementChannel = discovery.open(DISCOVERY_ROOM, undefined, {
				message: () => undefined,
				join: () => undefined,
				leave: () => undefined,
				problem: () => {
					replacementChannel = undefined;
				},
			});
		}
		if (deps.clock.monotonic() - replacementBroadcastAt < 5_000) return;
		replacementBroadcastAt = deps.clock.monotonic();
		const hostName = config.names[view.seat ?? seat];
		for (const row of candidates)
			replacementChannel.send({
				k: "replacement-offer",
				key,
				seat: row.seat,
				host: hostName,
			});
	}
	const coverTimer = community
		? setInterval(() => {
				void updateCommunityCover();
				updateCommunityDiscovery();
			}, 500)
		: undefined;

	const onGesture = (): void => voices.resume();
	room.addEventListener("pointerdown", onGesture);
	room.addEventListener("keydown", onGesture);
	document.addEventListener("visibilitychange", onPageStateChange);
	const unsubscribe = controller.onChange(render);
	call?.onChange(renderCall);
	if (deps.storage.persistent) {
		void deps.persist().then((answer) => {
			persisted = answer;
			render();
		});
	}
	render();
	renderCall();

	return () => {
		disposed = true;
		document.removeEventListener("keydown", onChatKey);
		said.dispose();
		if (invitationTimer !== undefined) window.clearTimeout(invitationTimer);
		if (replacementChannel) void replacementChannel.leave();
		replacementChannel = undefined;
		if (coverTimer !== undefined) clearInterval(coverTimer);
		callPresence.stop();
		botRunner?.stop();
		botHint.stop();
		botAssets.dispose();
		if (scoringTimer !== undefined) window.clearInterval(scoringTimer);
		table.dispose();
		deviceWatch.stop();
		biddingViewport.dispose();
		window.removeEventListener("resize", updateRoomCanvasScale);
		root.style.removeProperty("--room-canvas-scale");
		delete root.dataset.form;
		delete root.dataset.layout;
		unsubscribe();
		unsubscribeCamera?.();
		camera?.dispose();
		document.removeEventListener("visibilitychange", onPageStateChange);
		room.removeEventListener("pointerdown", onGesture);
		room.removeEventListener("keydown", onGesture);
		controller.setReportSource(() => undefined);
		controller.setReloadHandler(() => undefined);
		controller.setCallRequestHandler(() => undefined);
		memory?.stop();
		call?.dispose();
		audio.detach();
		voices.stop();
	};
}
