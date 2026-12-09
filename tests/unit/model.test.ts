import { describe, expect, it } from "vitest";
import { chatPayload } from "../../src/game/chat";
import { translator } from "../../src/i18n";
import type { ElectionView } from "../../src/p2p/election";
import { NOBODY_MS } from "../../src/p2p/limits";
import type { MeshDiagnostics } from "../../src/p2p/mesh";
import type { OutboxItem } from "../../src/p2p/outbox";
import type {
	CommandFailure,
	PeerView,
	TableStatus,
} from "../../src/p2p/table";
import type { Entry, Lobby, Roster } from "../../src/p2p/wire";
import {
	type JsonObject,
	type RoomConfig,
	SEATS,
	type Seat,
} from "../../src/protocol";
import {
	type BannerInput,
	bannerFor,
	bannerText,
	botPlays,
	callRecorded,
	callSeats,
	checkCreateFields,
	connectionDetail,
	connectionSummary,
	DEFAULT_CREATE_FIELDS,
	draftFor,
	heldSeats,
	type LobbyInput,
	lobbyScreen,
	networkLines,
	presentSeats,
	type RoomViewInput,
	recordedInCall,
	roomView,
	TEXT,
	vacantSeats,
} from "../../src/ui/model";

const TABLE_ID = "Table_ID-0123456789abc";
const CONFIG: RoomConfig = {
	names: { N: "player1", E: "player3", S: "player2", W: "player4" },
	scoring: "duplicate",
	botSetup: { seats: [], bidder: "sl" },
};
const AUTH = { term: 1, tag: "holder-W", inc: 1 };
const ALL = new Set<Seat>(["N", "E", "S", "W"]);

function chatEntry(
	seq: number,
	seat: Seat,
	text: string,
): Extract<Entry, { kind: "cmd" }> {
	const id = `00000000-0000-4000-8000-0000000000${String(seq).padStart(2, "0")}`;
	return {
		seq,
		auth: AUTH,
		prevAuth: seq === 1 ? null : AUTH,
		id,
		seat,
		gen: 1,
		kind: "cmd",
		payload: chatPayload(TABLE_ID, text),
		event: {
			v: 1,
			roomId: TABLE_ID,
			type: "event",
			seq,
			commandId: id,
			fromSeat: seat,
			fromName: CONFIG.names[seat],
			text,
		},
	};
}

function input(overrides: Partial<RoomViewInput> = {}): RoomViewInput {
	return {
		config: CONFIG,
		seat: "N",
		terminal: false,
		ready: true,
		held: ALL,
		online: ALL,
		hostSeat: "W",
		acked: {},
		entries: [],
		outbox: [],
		failures: [],
		undone: [],
		...overrides,
	};
}

describe("checkCreateFields", () => {
	it("defaults the host to South, trims assigned names, and leaves other seats to be named on entry", () => {
		const result = checkCreateFields({
			...DEFAULT_CREATE_FIELDS,
			names: { ...DEFAULT_CREATE_FIELDS.names, N: "  player1  ", S: "Alice" },
		});
		expect(result).toEqual({
			ok: true,
			config: {
				scoring: "duplicate",
				names: { N: "player1", E: "player", S: "Alice", W: "player" },
			},
			seat: "S",
		});
	});

	it("counts characters, not UTF-16 units, against the 40-character limit", () => {
		const forty = "🂡".repeat(40);
		const names = { ...DEFAULT_CREATE_FIELDS.names, E: forty, S: `${forty}x` };
		const result = checkCreateFields({ ...DEFAULT_CREATE_FIELDS, names });
		expect(result).toEqual({
			ok: false,
			errors: ["South: use at most 40 characters."],
		});
	});

	it("requires a host seat and the creator's own name, while other names are optional", () => {
		const names = { ...DEFAULT_CREATE_FIELDS.names, N: " ", W: "" };
		expect(
			checkCreateFields({ ...DEFAULT_CREATE_FIELDS, names, seat: "X" }),
		).toEqual({
			ok: false,
			errors: ["Choose your seat."],
		});
		expect(checkCreateFields(DEFAULT_CREATE_FIELDS)).toEqual({
			ok: false,
			errors: ["South: enter a name."],
		});
	});

	it("names each bot seat bot and keeps the host human", () => {
		const result = checkCreateFields({
			names: { N: "bot", E: " Bot ", S: "Alice", W: "" },
			seat: "S",
			bots: ["N", "E"],
		});
		expect(result).toEqual({
			ok: true,
			config: {
				scoring: "duplicate",
				names: { N: "bot", E: "bot", S: "Alice", W: "player" },
			},
			seat: "S",
		});
	});

	it("refuses a bot host, a bot with another name, and a human named bot", () => {
		expect(
			checkCreateFields({
				names: { N: "Bob", E: "bot", S: "bot", W: "Wendy" },
				seat: "S",
				bots: ["N", "S"],
			}),
		).toEqual({
			ok: false,
			errors: [
				"North: a bot has the name “bot”.",
				"East: only a bot can have the name “bot”.",
				"South: a bot cannot host the game.",
			],
		});
	});
});

describe("banner", () => {
	const banner = (
		status: TableStatus,
		election: ElectionView | null,
		supersededBy: BannerInput["supersededBy"] = null,
	) => bannerFor({ status, supersededBy, election });
	const waiting = (
		button: Extract<ElectionView, { phase: "waiting-for-host" }>["button"],
	) => banner("open", { phase: "waiting-for-host", absentMs: 12_400, button });

	it("shows one banner in the order of plan §4.9", () => {
		const unreachable: ElectionView = { phase: "host-unreachable" };
		expect(banner("expired", { phase: "superseded" })?.kind).toBe("expired");
		expect(banner("open", { phase: "superseded" })?.kind).toBe("superseded");
		expect(banner("superseded", unreachable)?.kind).toBe("superseded");
		expect(banner("incompatible", unreachable)?.kind).toBe("incompatible");
		expect(banner("full", unreachable)?.kind).toBe("full");
		expect(banner("connection-failed", unreachable)?.kind).toBe(
			"connection-failed",
		);
		expect(banner("open", unreachable)?.kind).toBe("host-unreachable");
		expect(banner("open", { phase: "becoming-host", self: true })).toEqual({
			kind: "becoming-host",
			self: true,
		});
		expect(banner("open", { phase: "nobody-here" })?.kind).toBe("nobody-here");
		expect(banner("starting", unreachable)?.kind).toBe("connecting");
		expect(banner("open", null)?.kind).toBe("connecting");
	});

	it("shows no banner while a host serves the table", () => {
		for (const phase of ["live", "host", "lobby"] as const)
			expect(banner("open", { phase })).toBeUndefined();
	});

	it("counts the waiting time in whole seconds and explains a disabled host button", () => {
		expect(waiting(null)).toEqual({
			kind: "waiting-for-host",
			seconds: 12,
			button: undefined,
		});
		expect(waiting({ enabled: true })).toMatchObject({
			button: { label: TEXT.becomeHost, enabled: true },
		});
		expect(waiting({ enabled: false, reason: "witness" })).toMatchObject({
			button: {
				enabled: false,
				hint: "Another player must be online to confirm",
			},
		});
		const shown = waiting(null);
		expect(shown && bannerText(shown)).toBe("Waiting for the host (12 s)");
	});

	it("says who holds a superseded tab's seat now", () => {
		const text = (by: BannerInput["supersededBy"]) => {
			const shown = banner("superseded", null, by);
			return shown && bannerText(shown);
		};
		expect(text(null)).toBe(TEXT.superseded);
		expect(text("tab")).toBe(
			`${TEXT.superseded}: another tab of this browser holds this seat now`,
		);
		expect(text("seat")).toBe(
			`${TEXT.superseded}: another device holds this seat now`,
		);
	});

	it("tells this page apart from another page that becomes the host", () => {
		expect(bannerText({ kind: "becoming-host", self: true })).toBe(
			"Becoming host…",
		);
		expect(bannerText({ kind: "becoming-host", self: false })).toBe(
			"A new host is taking over…",
		);
	});
});

describe("lobbyScreen", () => {
	const LOBBY: Lobby = {
		k: "lobby",
		auth: AUTH,
		config: CONFIG,
		idleMs: 0,
		seats: [
			{ seat: "N", available: true, online: false, mine: false },
			{ seat: "E", available: false, online: true, mine: false },
			{ seat: "S", available: true, online: false, mine: true },
			{ seat: "W", available: false, online: true, mine: false },
		],
	};
	const lobby = (overrides: Partial<LobbyInput> = {}) =>
		lobbyScreen({
			status: "open",
			supersededBy: null,
			election: { phase: "lobby" },
			lobby: LOBBY,
			heldElsewhere: [],
			...overrides,
		});

	it("lists all four seats, and offers only available seats that no active same-browser tab holds", () => {
		expect(lobby({ heldElsewhere: ["S"] })).toEqual({
			kind: "lobby",
			status: undefined,
			choices: [
				{ seat: "N", label: "North — player1", free: true },
				{ seat: "E", label: "East — player3 (taken)", free: false },
				{ seat: "S", label: "South — player2 (in another tab)", free: false },
				{ seat: "W", label: "West — player4 (taken)", free: false },
			],
			autoSeat: "N",
		});
	});

	it("names the host's seat and the bots' seats", () => {
		const seats = LOBBY.seats.map((row) =>
			row.seat === "W"
				? { ...row, host: true as const }
				: row.seat === "E"
					? { ...row, bot: true as const }
					: row,
		);
		const screen = lobby({ lobby: { ...LOBBY, seats } });
		expect(screen.kind === "lobby" && screen.choices).toEqual([
			{ seat: "N", label: "North — player1", free: true },
			{ seat: "E", label: "East — player3 (bot)", free: false },
			{ seat: "S", label: "South — player2", free: true },
			{ seat: "W", label: "West — player4 (host)", free: false },
		]);
		expect(screen.kind === "lobby" && screen.autoSeat).toBeUndefined();
		// The host's seat in another tab of this browser is still the host's seat.
		const own = lobby({ lobby: { ...LOBBY, seats }, heldElsewhere: ["W"] });
		expect(own.kind === "lobby" && own.choices?.[3]).toEqual({
			seat: "W",
			label: "West — player4 (host)",
			free: false,
		});
	});

	it("with the none flag, takes the only free seat of the host's lobby, but not the seat that this browser held", () => {
		const only = (seat: Seat, mine: boolean): Lobby => ({
			...LOBBY,
			seats: LOBBY.seats.map((row) => ({
				...row,
				available: row.seat === seat,
				mine: row.seat === seat && mine,
			})),
		});
		const auto = (input: Partial<LobbyInput>) => {
			const screen = lobby({ none: true, ...input });
			return screen.kind === "lobby" ? screen.autoSeat : "no lobby";
		};
		expect(auto({ lobby: only("S", false) })).toBe("S");
		expect(auto({ lobby: only("S", true) })).toBeUndefined();
		expect(auto({ none: false, lobby: only("S", true) })).toBe("S");
		expect(auto({})).toBeUndefined();
	});

	it("before the host's lobby, shows the setup's seats but offers none of them", () => {
		const setup = { setup: { config: CONFIG }, lobby: null };
		for (const election of [
			{ phase: "connecting" },
			{ phase: "lobby" },
			{ phase: "host-unreachable" },
			{ phase: "waiting-for-host", absentMs: NOBODY_MS - 1000, button: null },
		] as const) {
			const screen = lobby({ ...setup, election, heldElsewhere: ["N"] });
			expect(screen.kind === "lobby" && screen.choices).toEqual([
				{ seat: "N", label: "North — player1 (in another tab)", free: false },
				{
					seat: "E",
					label: "East — player3 (waiting for the host)",
					free: false,
				},
				{
					seat: "S",
					label: "South — player2 (waiting for the host)",
					free: false,
				},
				{
					seat: "W",
					label: "West — player4 (waiting for the host)",
					free: false,
				},
			]);
			expect(screen.kind === "lobby" && screen.autoSeat).toBeUndefined();
		}
	});

	it("when no host is found, offers the setup's seats, and takes the last one only without the none flag", () => {
		const setup = { setup: { config: CONFIG }, lobby: null };
		const waited = lobby({
			...setup,
			election: {
				phase: "waiting-for-host",
				absentMs: NOBODY_MS,
				button: null,
			},
		});
		expect(
			waited.kind === "lobby" && waited.choices?.every((c) => c.free),
		).toBe(true);
		const screen = lobby({
			...setup,
			election: { phase: "nobody-here" },
			heldElsewhere: ["N", "E", "W"],
		});
		expect(screen.kind === "lobby" && screen.choices).toEqual([
			{ seat: "N", label: "North — player1 (in another tab)", free: false },
			{ seat: "E", label: "East — player3 (in another tab)", free: false },
			{ seat: "S", label: "South — player2", free: true },
			{ seat: "W", label: "West — player4 (in another tab)", free: false },
		]);
		expect(screen.kind === "lobby" && screen.autoSeat).toBe("S");
		const none = lobby({
			...setup,
			election: { phase: "nobody-here" },
			heldElsewhere: ["N", "E", "W"],
			none: true,
		});
		expect(none.kind === "lobby" && none.autoSeat).toBeUndefined();
	});

	it("marks the setup's bot seats as bot seats, because the seed gives them to bots", () => {
		const setup = {
			setup: {
				config: {
					...CONFIG,
					names: { ...CONFIG.names, E: "bot", W: "bot" },
					botSetup: { seats: ["E", "W"] as Seat[], bidder: "sl" as const },
				},
			},
			lobby: null,
		};
		const waiting = lobby({
			...setup,
			election: { phase: "waiting-for-host", absentMs: 3000, button: null },
		});
		expect(waiting.kind === "lobby" && waiting.choices).toEqual([
			{
				seat: "N",
				label: "North — player1 (waiting for the host)",
				free: false,
			},
			{ seat: "E", label: "East — bot (bot)", free: false },
			{
				seat: "S",
				label: "South — player2 (waiting for the host)",
				free: false,
			},
			{ seat: "W", label: "West — bot (bot)", free: false },
		]);
		const screen = lobby({
			...setup,
			election: { phase: "nobody-here" },
			heldElsewhere: ["N"],
		});
		expect(screen.kind === "lobby" && screen.choices).toEqual([
			{ seat: "N", label: "North — player1 (in another tab)", free: false },
			{ seat: "E", label: "East — bot (bot)", free: false },
			{ seat: "S", label: "South — player2", free: true },
			{ seat: "W", label: "West — bot (bot)", free: false },
		]);
		expect(screen.kind === "lobby" && screen.autoSeat).toBe("S");
	});

	it("waits for the host's lobby before it lists seats, and names a seat by its compass point until the config is known", () => {
		expect(
			lobby({
				lobby: null,
				heldElsewhere: ["E"],
				election: { phase: "waiting-for-host", absentMs: 3000, button: null },
			}),
		).toEqual({
			kind: "lobby",
			status: "Waiting for the host (3 s)",
			choices: undefined,
			autoSeat: undefined,
		});
	});

	it("replaces the lobby when the page cannot take a seat", () => {
		expect(lobby({ status: "expired" })).toEqual({ kind: "expired" });
		expect(lobby({ status: "incompatible" })).toEqual({
			kind: "problem",
			text: "The other players use another version of the app. Reload the page.",
		});
		expect(lobby({ status: "connection-failed" }).kind).toBe("problem");
		expect(lobby({ status: "full" }).kind).toBe("problem");
	});
});

describe("networkLines", () => {
	const NETWORK: MeshDiagnostics = {
		trackersOpen: 2,
		trackers: 3,
		nostrOpen: 4,
		nostrRelays: 5,
		mqttOpen: 6,
		mqttBrokers: 7,
		relays: [],
		stun: null,
		webRtc: null,
		peers: 2,
		wrongKey: 1,
		unreachable: 1,
		refused: 0,
		incompatible: 0,
		dropped: {
			malformed: 0,
			incompatible: 0,
			foreign: 0,
			oversize: 0,
			rate: 0,
			stranger: 0,
		},
		sendFailures: 0,
		pairRooms: 1,
		repaired: 2,
		pairTimeouts: 3,
		unattached: 1,
		rejoins: 4,
		silentCloses: [],
	};
	const PEERS: PeerView[] = [
		{
			peer: "peer-e",
			seat: "E",
			check: { state: "ready", rttMs: 41.6 },
			path: { local: "srflx", remote: "srflx" },
		},
		{ peer: "peer-s", seat: "S", check: { state: "checking" }, path: null },
		{
			peer: "visitor",
			seat: null,
			check: { state: "ready", rttMs: 9 },
			path: null,
		},
	];

	it("shows counts and checked players only", () => {
		expect(
			networkLines({
				network: NETWORK,
				peers: PEERS,
				publicAddress: true,
				persistent: true,
				persisted: true,
			}),
		).toEqual([
			{ label: "Trackers reachable", value: "2 of 3" },
			{ label: "Nostr relays reachable", value: "4 of 5" },
			{ label: "MQTT brokers reachable", value: "6 of 7" },
			{ label: "WebRTC in this browser", value: "checking" },
			{ label: "Local candidates", value: "checking" },
			{ label: "Direct connections", value: "3" },
			{ label: "Players checked", value: "East (42 ms)" },
			{ label: "Pages not reachable directly", value: "1" },
			{
				label: "Link repair rooms",
				value: "1 open, 2 repaired, 3 timed out (1 after connecting)",
			},
			{ label: "Rejoins with no links", value: "4" },
			{ label: "Public address found", value: "yes" },
			{ label: "Ignored wrong-key attempts", value: "1" },
			{ label: "Storage", value: "kept by the browser" },
		]);
	});

	it("lists each tracker, Nostr relay, MQTT broker and STUN server by host name after the counts and the WebRTC check", () => {
		const lines = networkLines({
			network: {
				...NETWORK,
				relays: [
					{
						kind: "tracker",
						url: "wss://tracker.example.org/announce",
						open: true,
						heardAgoMs: 2600,
					},
					{
						kind: "nostr",
						url: "wss://relay.example.net",
						open: true,
						heardAgoMs: undefined,
					},
					{
						kind: "nostr",
						url: "wss://down.example.com/",
						open: false,
						heardAgoMs: 61_000,
					},
					{
						kind: "mqtt",
						url: "wss://broker.example.com:8084/mqtt",
						open: true,
						heardAgoMs: 1200,
					},
				],
				stun: [
					{ url: "stun:stun.example.org:3478", state: "answered" },
					{ url: "stun:other.example.org", state: "no-answer" },
					{ url: "stun:third.example.org", state: "checking" },
				],
			},
			peers: [],
			publicAddress: false,
			persistent: true,
			persisted: true,
		});
		expect(lines.slice(0, 11)).toEqual([
			{ label: "Trackers reachable", value: "2 of 3" },
			{ label: "Nostr relays reachable", value: "4 of 5" },
			{ label: "MQTT brokers reachable", value: "6 of 7" },
			{ label: "WebRTC in this browser", value: "checking" },
			{
				label: "Tracker tracker.example.org",
				value: "open, heard 3 s ago",
			},
			{
				label: "Nostr relay relay.example.net",
				value: "open, nothing heard yet",
			},
			{ label: "Nostr relay down.example.com", value: "closed" },
			{
				label: "MQTT broker broker.example.com:8084",
				value: "open, heard 1 s ago",
			},
			{ label: "STUN stun.example.org:3478", value: "answered" },
			{ label: "STUN other.example.org", value: "no answer" },
			{ label: "STUN third.example.org", value: "checking" },
		]);
	});

	it("sums up the trackers, the Nostr relays, the MQTT brokers, the WebRTC check, the direct connections and the public address in one line", () => {
		expect(
			connectionSummary({
				network: NETWORK,
				peers: PEERS,
				publicAddress: true,
			}),
		).toBe(
			"Trackers reachable: 2 of 3 · Nostr relays reachable: 4 of 5 · MQTT brokers reachable: 6 of 7 · WebRTC in this browser: checking · Direct connections: 3 · Public address found: yes",
		);
		expect(
			connectionSummary({ network: null, peers: [], publicAddress: false }),
		).toBe(
			"Trackers reachable: not started · Nostr relays reachable: not started · MQTT brokers reachable: not started · WebRTC in this browser: checking · Direct connections: 0 · Public address found: no",
		);
		const webRtc = (channel: "open" | "failed") =>
			connectionSummary({
				network: {
					...NETWORK,
					webRtc: { kind: "checked", candidates: [], channel },
				},
				peers: [],
				publicAddress: false,
			}).split(" · ")[3];
		expect(webRtc("open")).toBe("WebRTC in this browser: works");
		expect(webRtc("failed")).toBe("WebRTC in this browser: failed");
		expect(
			connectionSummary({
				network: { ...NETWORK, webRtc: { kind: "missing" } },
				peers: [],
				publicAddress: false,
			}).split(" · ")[3],
		).toBe("WebRTC in this browser: missing");
	});

	it("writes the counts of the summary in the page's language", () => {
		const counts = (locale: "de" | "hu") =>
			connectionSummary({
				network: NETWORK,
				peers: PEERS,
				publicAddress: true,
				t: translator(locale),
			})
				.split(" · ")
				.slice(0, 3)
				.map((line) => line.slice(line.indexOf(": ") + 2));
		expect(counts("de")).toEqual(["2 von 3", "4 von 5", "6 von 7"]);
		expect(counts("hu")).toEqual(["3 közül 2", "5 közül 4", "7 közül 6"]);
	});

	it("adds the summary to the banners that wait for a connection only", () => {
		const input = { network: null, peers: [], publicAddress: false };
		const detail = (shown: Parameters<typeof connectionDetail>[0]) =>
			connectionDetail(shown, input);
		const summary = connectionSummary(input);
		expect(detail({ kind: "connecting" })).toBe(summary);
		expect(
			detail({ kind: "waiting-for-host", seconds: 3, button: undefined }),
		).toBe(summary);
		expect(detail({ kind: "host-unreachable" })).toBe(summary);
		expect(detail({ kind: "nobody-here" })).toBe(summary);
		expect(detail({ kind: "connection-failed" })).toBe(summary);
		expect(detail({ kind: "becoming-host", self: false })).toBe(summary);
		expect(detail({ kind: "expired" })).toBeUndefined();
		expect(detail({ kind: "superseded", by: "tab" })).toBeUndefined();
		expect(detail({ kind: "incompatible" })).toBeUndefined();
		expect(detail({ kind: "full" })).toBeUndefined();
		expect(detail(undefined)).toBeUndefined();
	});

	it("shows the WebRTC check inside the page: whether its data channel works, and the kinds of local candidates", () => {
		const lines = (webRtc: MeshDiagnostics["webRtc"]) =>
			networkLines({
				network: { ...NETWORK, webRtc },
				peers: [],
				publicAddress: false,
				persistent: true,
				persisted: true,
			}).filter(
				(line) =>
					line.label === "WebRTC in this browser" ||
					line.label === "Local candidates",
			);
		expect(lines(null)).toEqual([
			{ label: "WebRTC in this browser", value: "checking" },
			{ label: "Local candidates", value: "checking" },
		]);
		expect(
			lines({
				kind: "checked",
				candidates: ["host mDNS", "srflx IPv4", "srflx IPv6"],
				channel: "open",
			}),
		).toEqual([
			{ label: "WebRTC in this browser", value: "works" },
			{
				label: "Local candidates",
				value: "host mDNS, srflx IPv4, srflx IPv6",
			},
		]);
		expect(
			lines({ kind: "checked", candidates: [], channel: "failed" }),
		).toEqual([
			{ label: "WebRTC in this browser", value: "failed" },
			{ label: "Local candidates", value: "none" },
		]);
		// The panel keeps the summary's lines at its top, so the WebRTC line stays where the summary showed it.
		const panel = networkLines({
			network: {
				...NETWORK,
				relays: [
					{
						kind: "tracker",
						url: "wss://t.test",
						open: true,
						heardAgoMs: undefined,
					},
				],
				stun: [{ url: "stun:a.test", state: "answered" }],
			},
			peers: [],
			publicAddress: false,
			persistent: true,
			persisted: true,
		});
		expect(panel.slice(0, 4).map((line) => line.label)).toEqual([
			"Trackers reachable",
			"Nostr relays reachable",
			"MQTT brokers reachable",
			"WebRTC in this browser",
		]);
	});

	it("counts a STUN answer or a server-reflexive candidate of the check as a public address, before any link", () => {
		const found = (network: MeshDiagnostics) =>
			connectionSummary({ network, peers: [], publicAddress: false }).endsWith(
				"Public address found: yes",
			);
		expect(found(NETWORK)).toBe(false);
		expect(
			found({
				...NETWORK,
				stun: [{ url: "stun:a.test", state: "answered" }],
			}),
		).toBe(true);
		expect(
			found({
				...NETWORK,
				webRtc: {
					kind: "checked",
					candidates: ["srflx IPv6"],
					channel: "open",
				},
			}),
		).toBe(true);
		expect(
			found({
				...NETWORK,
				stun: [{ url: "stun:a.test", state: "no-answer" }],
				webRtc: { kind: "checked", candidates: ["host IPv4"], channel: "open" },
			}),
		).toBe(false);
	});

	it("reports the storage in the words of plan §4.3", () => {
		const storage = (persistent: boolean, persisted: boolean | undefined) =>
			networkLines({
				network: null,
				peers: [],
				publicAddress: false,
				persistent,
				persisted,
			}).find((line) => line.label === "Storage")?.value;
		expect(storage(false, undefined)).toBe(
			"memory only: a reload loses this copy",
		);
		expect(storage(true, undefined)).toBe("stored in this browser");
		expect(storage(true, false)).toBe("stored; the browser may clear it");
	});
});

describe("seats", () => {
	it("counts a seat as present when the roster binds its peer at the seat's current generation", () => {
		const roster: Roster = {
			k: "roster",
			auth: AUTH,
			seats: [
				{ seat: "N", holder: "h-n", gen: 2, acked: 0 },
				{ seat: "E", holder: "h-e", gen: 1, acked: 0 },
				{ seat: "S", holder: null, gen: 1, acked: 0 },
				{ seat: "W", holder: "h-w", gen: 1, acked: 0 },
			],
			peers: [
				{ peer: "peer-n", seat: "N", gen: 1 },
				{ peer: "peer-e", seat: "E", gen: 1 },
			],
			bots: [],
			autoplaySeats: [],
		};
		expect([...presentSeats("W", roster)].sort()).toEqual(["E", "W"]);
		expect([...presentSeats(null, null)]).toEqual([]);
		expect([...heldSeats(roster.seats)].sort()).toEqual(["E", "N", "W"]);
	});

	it("keeps a seat in the call only while its own page is there and no bot that the host chose plays it", () => {
		const roster: Roster = {
			k: "roster",
			auth: AUTH,
			seats: [
				{ seat: "N", holder: "h-n", gen: 1, acked: 0 },
				{ seat: "E", holder: "h-e", gen: 1, acked: 0 },
				{ seat: "S", holder: "h-s", gen: 1, acked: 0 },
				{ seat: "W", holder: "h-w", gen: 1, acked: 0 },
			],
			peers: [
				{ peer: "peer-n", seat: "N", gen: 1 },
				{ peer: "peer-e", seat: "E", gen: 1 },
			],
			// The host chose the bot of North; East asked for autoplay; South asked for it and left.
			bots: ["N", "E", "S"],
			autoplaySeats: ["E", "S"],
		};
		expect([...callSeats("W", roster)].sort()).toEqual(["E", "W"]);
		expect(SEATS.filter((seat) => botPlays(roster, seat))).toEqual(["N"]);
		expect([...callSeats(null, null)]).toEqual([]);
	});

	it("counts a seat as vacant when a bot that the host chose plays it alone or nobody holds it", () => {
		const roster: Roster = {
			k: "roster",
			auth: AUTH,
			seats: [
				{ seat: "N", holder: "h-n", gen: 1, acked: 0 },
				{ seat: "E", holder: "h-e", gen: 1, acked: 0 },
				{ seat: "S", holder: null, gen: 0, acked: 0 },
				{ seat: "W", holder: "h-w", gen: 1, acked: 0 },
			],
			peers: [{ peer: "peer-e", seat: "E", gen: 1 }],
			bots: ["N", "E"],
			autoplaySeats: ["E"],
		};
		const held = heldSeats(roster.seats);
		expect([...vacantSeats(roster, held)].sort()).toEqual(["N", "S"]);
		expect([...vacantSeats(null, held)]).toEqual(["S"]);
	});

	it("takes a seat's call record only when it is in the call, belongs to the current holder, and the seat can call", () => {
		const roster: Roster = {
			k: "roster",
			auth: AUTH,
			seats: [
				{ seat: "N", holder: "h-n", gen: 1, acked: 0 },
				{ seat: "E", holder: "h-e2", gen: 2, acked: 0 },
				{ seat: "S", holder: "h-s", gen: 1, acked: 0 },
				{ seat: "W", holder: "h-w", gen: 1, acked: 0 },
			],
			peers: [],
			bots: [],
			autoplaySeats: [],
		};
		const record = (holder: string, inCall: boolean) => ({
			version: 1,
			prefs: {
				inCall,
				send: { audio: true, video: false },
				receive: { audio: true, video: true },
			},
			form: "desktop" as const,
			holder,
		});
		const records = {
			N: record("h-n", true),
			// The previous holder of East joined the call.
			E: record("h-e1", true),
			S: record("h-s", false),
			W: record("h-w", true),
		};
		expect(
			Object.keys(recordedInCall(records, roster, new Set(SEATS))),
		).toEqual(["N", "W"]);
		expect(
			Object.keys(recordedInCall(records, roster, new Set<Seat>(["N"]))),
		).toEqual(["N"]);
		expect(recordedInCall(records, null, new Set(SEATS))).toEqual({});
		expect([...callRecorded(records, roster)]).toEqual(["N", "W"]);
		// Without a roster the holder is unknown: each record with the call on counts.
		expect([...callRecorded(records, null)]).toEqual(["N", "E", "W"]);
	});
});

describe("roomView", () => {
	it("counts receipts from the seats other than the sender", () => {
		const view = roomView(
			input({
				entries: [chatEntry(1, "W", "hello all")],
				acked: { N: 1, E: 0, S: 1, W: 1 },
			}),
		);
		expect(view.transcript).toEqual([
			{
				seq: 1,
				from: "West — player4",
				text: "hello all",
				receivedBy: 2,
				of: 3,
			},
		]);
	});

	it("leaves seat changes and table events out of the messages", () => {
		const { payload: _, ...base } = chatEntry(1, "N", "");
		const claim: Entry = {
			...base,
			kind: "seat",
			op: { type: "claim", holder: "h-n" },
			event: {},
		};
		const call = chatEntry(2, "N", "");
		const tableEvent: Entry = {
			...call,
			payload: {
				v: 1,
				roomId: TABLE_ID,
				type: "call",
				board: 1,
				at: 0,
				call: "1S",
			},
			event: { ...call.event, kind: "call" },
		};
		const view = roomView(
			input({ entries: [claim, tableEvent, chatEntry(3, "E", "good luck")] }),
		);
		expect(view.transcript.map((line) => [line.seq, line.text])).toEqual([
			[3, "good luck"],
		]);
	});

	it("lists this seat's unconfirmed messages: undone, refused with the reason, and waiting in the outbox", () => {
		const item = (
			n: number,
			state: OutboxItem["state"],
			waiting?: string,
		): OutboxItem => ({
			id: `local-${n}`,
			payload: chatPayload(TABLE_ID, `m${n}`),
			order: n,
			state,
			...(waiting === undefined ? {} : { waiting }),
		});
		const failure = (
			n: number,
			status: CommandFailure["status"],
			reason?: string,
		): CommandFailure => ({
			id: `failed-${n}`,
			payload: chatPayload(TABLE_ID, `f${n}`),
			status,
			...(reason === undefined ? {} : { reason }),
		});
		const play: JsonObject = {
			v: 1,
			roomId: TABLE_ID,
			type: "play",
			board: 1,
			at: 4,
			card: "S7",
		};
		const view = roomView(
			input({
				undone: [chatEntry(5, "N", "lost")],
				failures: [
					failure(1, "rejected", "message is empty"),
					failure(2, "full"),
				],
				outbox: [
					item(1, "queued"),
					item(2, "sent"),
					item(3, "accepted"),
					item(4, "queued", "Waiting for East to come back"),
					{ id: "local-5", payload: play, order: 5, state: "queued" },
				],
			}),
		);
		expect(
			view.pending.map((line) => [line.text, line.state, line.reason]),
		).toEqual([
			["lost", "undone", undefined],
			["f1", "not-sent", "message is empty"],
			["f2", "not-sent", "the table is full"],
			["m1", "pending", undefined],
			["m2", "sending", undefined],
			["m3", "sending", undefined],
			["m4", "pending", "Waiting for East to come back"],
		]);
	});

	it("lets a seated tab always send, with a hint while no host is connected, but not a terminal tab", () => {
		expect(roomView(input()).send).toEqual({ label: TEXT.send, enabled: true });
		expect(roomView(input({ ready: false })).send).toEqual({
			label: TEXT.send,
			enabled: true,
			hint: TEXT.sendHint,
		});
		expect(roomView(input({ terminal: true })).send.enabled).toBe(false);
	});

	it("marks seats online, offline or free; any seated player may release another player's offline seat", () => {
		const held = new Set<Seat>(["N", "S", "W"]);
		const online = new Set<Seat>(["N", "W"]);
		const view = roomView(input({ held, online, hostSeat: "W" }));
		expect(
			view.roster.map((row) => [row.seat, row.state, row.host, row.releasable]),
		).toEqual([
			["N", "online", false, false],
			["E", "free", false, false],
			["S", "offline", false, true],
			["W", "online", true, false],
		]);
		const terminal = roomView(input({ held, online, terminal: true }));
		expect(terminal.roster.some((row) => row.releasable)).toBe(false);
	});

	it("fills the send field with a test message from the own seat", () => {
		expect(draftFor("E")).toBe("Connection test from East");
	});
});
