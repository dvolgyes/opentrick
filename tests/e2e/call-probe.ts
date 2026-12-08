import { expect, type Locator, type Page } from "@playwright/test";
import { PRESETS } from "../../src/call/policy";
import type { SeatKey } from "./room";

/**
 * The call probe and page helpers shared by the call specs. The probe runs in each tab before the app: it wraps
 * the browser APIs that a call uses and counts their use. It records only counts, states, times, track ids and
 * byte or frame totals, never session descriptions, addresses or message contents.
 *
 * Each peer connection of a tab is a game link of the table mesh (Trystero, one data channel). The call puts its
 * media sections on the same connection (src/call/peer.ts, ADR 0009). The probe marks what the page does with a
 * connection: a data channel makes it a game link, a transceiver makes it a media link too.
 */

export interface PeerRecord {
	/** The connection has a data channel: a game link. */
	channel: boolean;
	/** The connection has a media section: a call link. */
	media: boolean;
	/** When the page closed the connection. */
	closedAt: number | null;
	/** The connection states it went through. */
	readonly states: string[];
}

export interface CallProbe {
	/** Every peer connection of this tab, in creation order, with its record at the same index. */
	readonly connections: RTCPeerConnection[];
	readonly records: PeerRecord[];
	/** The connections with media sections, in the order the probe recognized them. */
	readonly peers: RTCPeerConnection[];
	/**
	 * The connection is open and has a section that this page lets send or receive (its direction), and that the
	 * last negotiation left active (its current direction). A pair where neither side sends has only inactive
	 * sections. Leave sets the directions inactive at once; the negotiation follows, or never comes when the page
	 * left the room, because Trystero keeps an idle connection open for about two minutes without signaling.
	 */
	readonly carriesMedia: (peer: RTCPeerConnection) => boolean;
	readonly tracks: MediaStreamTrack[];
	/** The devices of each capture request, in order. */
	readonly requests: { readonly audio: boolean; readonly video: boolean }[];
	/** The send and arrival times of each call message (`opentrick-call` frame) on the data channels of this tab. */
	readonly callSent: number[];
	readonly callReceived: number[];
	captures: number;
	/** Holds each captured stream back this long before the app gets it. */
	captureDelayMs: number;
	/** Holds each call message back this long before it goes on the data channel. */
	callSendDelayMs: number;
}

export interface ProbeCounts {
	/**
	 * Connections that ever had a media section, and those that are open with a negotiated section that is not
	 * inactive. Leave sets the sections inactive and keeps the connection, because it is the game link.
	 */
	readonly peers: number;
	readonly openPeers: number;
	readonly captures: number;
	readonly liveTracks: number;
	/** Call messages sent and received. */
	readonly callSent: number;
	readonly callReceived: number;
}

export type Kind = "audio" | "video";

/** Runs in the page before the app, so it may use nothing from this module. */
export function installCallProbe(): void {
	const probe: CallProbe = {
		connections: [],
		records: [],
		peers: [],
		carriesMedia: (peer) => {
			const active = ["sendrecv", "sendonly", "recvonly"];
			return (
				peer.connectionState !== "closed" &&
				peer
					.getTransceivers()
					.some(
						(transceiver) =>
							active.includes(transceiver.direction) &&
							active.includes(transceiver.currentDirection ?? ""),
					)
			);
		},
		tracks: [],
		requests: [],
		callSent: [],
		callReceived: [],
		captures: 0,
		captureDelayMs: 0,
		callSendDelayMs: 0,
	};
	Object.defineProperty(window, "__callProbe", { value: probe });

	// Trystero wraps each action frame in a room frame: byte 0 is 1, bytes 1..2 give the length of the room token,
	// and the action frame follows the token. The action frame (wire version 2) names its action in its bytes
	// 2..33, padded with zeros, when it is an inline message (kind 0) or the offer of a large one (kind 1). Its
	// byte 1 holds the kind in the low 4 bits and the payload format in the high 4 bits. Only the token length,
	// the kind and the name are read.
	const callName = new TextEncoder().encode("opentrick-call");
	const isCallFrame = (data: unknown): boolean => {
		const bytes =
			data instanceof ArrayBuffer
				? new Uint8Array(data)
				: ArrayBuffer.isView(data)
					? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
					: undefined;
		if (bytes === undefined || bytes.length < 3 || bytes[0] !== 1) return false;
		const start = 3 + (((bytes[1] ?? 0) << 8) | (bytes[2] ?? 0));
		if (bytes.length < start + 36 || bytes[start] !== 2) return false;
		const kind = (bytes[start + 1] ?? 0) & 0x0f;
		if (kind !== 0 && kind !== 1) return false;
		for (let at = 0; at < 32; at++) {
			if (bytes[start + 2 + at] !== (callName[at] ?? 0)) return false;
		}
		return true;
	};
	const watched = new WeakSet<RTCDataChannel>();
	const watch = (channel: RTCDataChannel): void => {
		if (watched.has(channel)) return;
		watched.add(channel);
		channel.addEventListener("message", (event: MessageEvent) => {
			if (isCallFrame(event.data)) probe.callReceived.push(Date.now());
		});
	};
	const send = RTCDataChannel.prototype.send as (
		this: RTCDataChannel,
		data: unknown,
	) => void;
	(RTCDataChannel.prototype as { send: (data: unknown) => void }).send =
		function (this: RTCDataChannel, data: unknown) {
			if (!isCallFrame(data)) {
				send.call(this, data);
				return;
			}
			probe.callSent.push(Date.now());
			// A delay holds back the inline frame or the first frame of a large message, not its later chunks.
			// Call messages fit inline, so their order stays.
			const delay = probe.callSendDelayMs;
			if (delay <= 0) {
				send.call(this, data);
				return;
			}
			setTimeout(() => {
				if (this.readyState === "open") send.call(this, data);
			}, delay);
		};

	// No private class members here: Playwright compiles them to helper functions that the page does not have,
	// and the first new connection would throw.
	const recordOf = new WeakMap<RTCPeerConnection, PeerRecord>();
	const markChannel = (connection: RTCPeerConnection): void => {
		const record = recordOf.get(connection);
		if (record !== undefined) record.channel = true;
	};
	const markMedia = (connection: RTCPeerConnection): void => {
		const record = recordOf.get(connection);
		if (record === undefined || record.media) return;
		record.media = true;
		probe.peers.push(connection);
	};
	const Native = window.RTCPeerConnection;
	window.RTCPeerConnection = class extends Native {
		constructor(configuration?: RTCConfiguration) {
			super(configuration);
			const record: PeerRecord = {
				channel: false,
				media: false,
				closedAt: null,
				states: [],
			};
			recordOf.set(this, record);
			probe.connections.push(this);
			probe.records.push(record);
			this.addEventListener("connectionstatechange", () =>
				record.states.push(this.connectionState),
			);
			this.addEventListener("datachannel", (event: RTCDataChannelEvent) => {
				markChannel(this);
				watch(event.channel);
			});
			// The answering side gets its media sections from the remote offer.
			this.addEventListener("signalingstatechange", () => {
				if (this.getTransceivers().length > 0) markMedia(this);
			});
		}

		override createDataChannel(
			label: string,
			options?: RTCDataChannelInit,
		): RTCDataChannel {
			const channel = super.createDataChannel(label, options);
			markChannel(this);
			watch(channel);
			return channel;
		}

		override addTransceiver(
			trackOrKind: MediaStreamTrack | string,
			init?: RTCRtpTransceiverInit,
		): RTCRtpTransceiver {
			markMedia(this);
			return super.addTransceiver(trackOrKind, init);
		}

		override close(): void {
			const record = recordOf.get(this);
			if (record !== undefined && record.closedAt === null)
				record.closedAt = Date.now();
			super.close();
		}
	};

	const devices = navigator.mediaDevices;
	const capture = devices.getUserMedia.bind(devices);
	devices.getUserMedia = async (constraints) => {
		probe.captures += 1;
		probe.requests.push({
			audio: Boolean(constraints?.audio),
			video: Boolean(constraints?.video),
		});
		const stream = await capture(constraints);
		probe.tracks.push(...stream.getTracks());
		const delay = probe.captureDelayMs;
		if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
		return stream;
	};
}

export function counts(page: Page): Promise<ProbeCounts> {
	return page.evaluate(() => {
		const probe = (window as unknown as { __callProbe: CallProbe }).__callProbe;
		return {
			peers: probe.peers.length,
			openPeers: probe.peers.filter(probe.carriesMedia).length,
			captures: probe.captures,
			liveTracks: probe.tracks.filter((track) => track.readyState === "live")
				.length,
			callSent: probe.callSent.length,
			callReceived: probe.callReceived.length,
		};
	});
}

/**
 * The connected game links, and the connected connections that the probe could not classify. A connection that
 * is not connected yet does not count: Trystero keeps an offer ready for the trackers.
 */
export function links(
	page: Page,
): Promise<{ readonly mesh: number; readonly unknown: number }> {
	return page.evaluate(() => {
		const probe = (window as unknown as { __callProbe: CallProbe }).__callProbe;
		let mesh = 0;
		let unknown = 0;
		for (const [index, connection] of probe.connections.entries()) {
			if (connection.connectionState !== "connected") continue;
			const record = probe.records[index];
			if (record?.channel === true) mesh += 1;
			else if (record?.media !== true) unknown += 1;
		}
		return { mesh, unknown };
	});
}

/**
 * Cuts the game links of this tab, as a network change would: it closes every connected game connection, as the
 * harness `dropLinks` does. Trystero learns of the cut from the ICE state event. The call media on these
 * connections stops with them; the offer that Trystero keeps ready for the trackers stays open. Returns the
 * number of links cut.
 */
export function cutGameLinks(page: Page): Promise<number> {
	return page.evaluate(() => {
		const probe = (window as unknown as { __callProbe: CallProbe }).__callProbe;
		let closed = 0;
		for (const [index, connection] of probe.connections.entries()) {
			if (probe.records[index]?.channel !== true) continue;
			if (connection.connectionState !== "connected") continue;
			connection.close();
			// close() fires no state event on this side; Trystero reads the state on this event and drops the link.
			connection.dispatchEvent(new Event("iceconnectionstatechange"));
			closed += 1;
		}
		return closed;
	});
}

/** The send and arrival times of the call messages of this tab. */
export function callFrames(
	page: Page,
): Promise<{ readonly sent: number[]; readonly received: number[] }> {
	return page.evaluate(() => {
		const probe = (window as unknown as { __callProbe: CallProbe }).__callProbe;
		return { sent: [...probe.callSent], received: [...probe.callReceived] };
	});
}

/** From now on, this tab sends each call message `ms` milliseconds late; 0 sends at once again. */
export async function setCallSendDelay(page: Page, ms: number): Promise<void> {
	await page.evaluate((ms) => {
		(
			window as unknown as { __callProbe: CallProbe }
		).__callProbe.callSendDelayMs = ms;
	}, ms);
}

/**
 * The SSRC of the stream that this tab plays for `seat` (its `audio-` or `video-` element), read from the
 * receiver's inbound statistics. The partner's sender of that stream reports the same SSRC, so a test can find
 * the sender of one pair in another tab. An SSRC is a stream number, not an address.
 */
export function receivedSsrc(
	page: Page,
	seat: SeatKey,
	kind: Kind,
): Promise<number | undefined> {
	return page.evaluate(
		async ({ seat, kind }) => {
			const probe = (window as unknown as { __callProbe: CallProbe })
				.__callProbe;
			const element = document.querySelector(`[data-testid="${kind}-${seat}"]`);
			const stream =
				element instanceof HTMLMediaElement ? element.srcObject : null;
			if (!(stream instanceof MediaStream)) return undefined;
			const track = stream.getTracks().find((track) => track.kind === kind);
			if (track === undefined) return undefined;
			for (const peer of probe.peers) {
				if (peer.connectionState === "closed") continue;
				for (const transceiver of peer.getTransceivers()) {
					if (transceiver.receiver.track.id !== track.id) continue;
					const stats = await transceiver.receiver.getStats();
					for (const report of stats.values()) {
						if (report.type === "inbound-rtp" && report.kind === kind)
							return report.ssrc as number;
					}
				}
			}
			return undefined;
		},
		{ seat, kind },
	);
}

/**
 * The senders of the medium on the open call links of this tab, in link order: the SSRC, whether a track is
 * attached, and the bytes sent in 2 s.
 */
export function senderFlow(
	page: Page,
	kind: Kind,
): Promise<
	{
		readonly ssrc: number | undefined;
		readonly track: boolean;
		readonly bytes: number;
	}[]
> {
	return page.evaluate(async (kind) => {
		const probe = (window as unknown as { __callProbe: CallProbe }).__callProbe;
		const senders = probe.peers
			.filter((peer) => peer.connectionState !== "closed")
			.flatMap((peer) => peer.getTransceivers())
			.filter((transceiver) => transceiver.receiver.track.kind === kind)
			.map((transceiver) => transceiver.sender);
		const measure = () =>
			Promise.all(
				senders.map(async (sender) => {
					let ssrc: number | undefined;
					let bytes = 0;
					for (const report of (await sender.getStats()).values()) {
						if (report.type !== "outbound-rtp") continue;
						ssrc = report.ssrc as number;
						bytes = report.bytesSent as number;
					}
					return { ssrc, bytes };
				}),
			);
		const before = await measure();
		await new Promise((resolve) => setTimeout(resolve, 2_000));
		const after = await measure();
		return senders.map((sender, index) => ({
			ssrc: after[index]?.ssrc ?? before[index]?.ssrc,
			track: sender.track !== null,
			bytes: (after[index]?.bytes ?? 0) - (before[index]?.bytes ?? 0),
		}));
	}, kind);
}

/** The capture requests of this tab that asked for the device. */
export function requestsFor(page: Page, kind: Kind): Promise<number> {
	return page.evaluate(
		(kind) =>
			(
				window as unknown as { __callProbe: CallProbe }
			).__callProbe.requests.filter((request) => request[kind]).length,
		kind,
	);
}

/**
 * The bytes of the medium that each open call link (`carriesMedia`) received, by probe index. With `every`, each
 * connection that is not closed and ever had a media section counts, also one that this page set inactive.
 */
export function peerBytes(
	page: Page,
	kind: Kind,
	every = false,
): Promise<Record<number, number>> {
	return page.evaluate(
		async ({ kind, every }) => {
			const probe = (window as unknown as { __callProbe: CallProbe })
				.__callProbe;
			const bytes: Record<number, number> = {};
			for (const [index, peer] of probe.peers.entries()) {
				if (
					peer.connectionState === "closed" ||
					(!every && !probe.carriesMedia(peer))
				)
					continue;
				let total = 0;
				const report = await peer.getStats();
				report.forEach(
					(entry: { type: string; kind?: string; bytesReceived?: number }) => {
						if (entry.type === "inbound-rtp" && entry.kind === kind)
							total += entry.bytesReceived ?? 0;
					},
				);
				bytes[index] = total;
			}
			return bytes;
		},
		{ kind, every },
	);
}

/** The audio bytes this tab received over all its open call links. */
export async function receivedAudioBytes(page: Page): Promise<number> {
	return Object.values(await peerBytes(page, "audio")).reduce(
		(sum, bytes) => sum + bytes,
		0,
	);
}

/**
 * The audio bytes each open call link received in two seconds, sorted. The first half second lets the packets
 * in flight land. A tone at 8 kbit/s and more gives about 2000 bytes; silence gives 0. `every` as in `peerBytes`.
 */
export async function peerAudioGrowth(
	page: Page,
	every = false,
): Promise<number[]> {
	await page.waitForTimeout(500);
	const before = await peerBytes(page, "audio", every);
	await page.waitForTimeout(2_000);
	const after = await peerBytes(page, "audio", every);
	return Object.entries(after)
		.map(([index, total]) => total - (before[Number(index)] ?? 0))
		.sort((a, b) => a - b);
}

/** Bytes in two seconds that only a live sender gives. */
export const SOUND = 1_000;

/** Waits until the received audio grows: sound arrives now, not only earlier. */
export async function expectAudioArrives(page: Page): Promise<void> {
	const before = await receivedAudioBytes(page);
	await expect
		.poll(() => receivedAudioBytes(page), { timeout: 20_000 })
		.toBeGreaterThan(before + 1_000);
}

/** The negotiated direction of each transceiver of the medium over all open call links. */
export function directions(page: Page, kind: Kind): Promise<(string | null)[]> {
	return page.evaluate((kind) => {
		const probe = (window as unknown as { __callProbe: CallProbe }).__callProbe;
		return probe.peers
			.filter((peer) => peer.connectionState !== "closed")
			.flatMap((peer) => peer.getTransceivers())
			.filter((transceiver) => transceiver.receiver.track.kind === kind)
			.map((transceiver) => transceiver.currentDirection);
	}, kind);
}

export function setCaptureDelay(page: Page, ms: number): Promise<void> {
	return page.evaluate((delay) => {
		(
			window as unknown as { __callProbe: CallProbe }
		).__callProbe.captureDelayMs = delay;
	}, ms);
}

/** Polls every 200 ms until the check holds, and returns the time when it was seen. */
export async function timeWhen(
	check: () => Promise<boolean>,
	timeout: number,
	interval = 200,
): Promise<number> {
	await expect.poll(check, { intervals: [interval], timeout }).toBe(true);
	return Date.now();
}

export const SEAT_NAMES: Readonly<Record<SeatKey, string>> = {
	N: "North",
	E: "East",
	S: "South",
	W: "West",
};

export const panel = (page: Page): Locator => page.getByTestId("call-panel");
export const note = (page: Page): Locator => page.getByTestId("call-note");

/**
 * The call note is for screen readers only (src/ui/call-panel.ts), so it takes no room in the call box. Playwright
 * counts its 1 px box as visible, so the check measures the box.
 */
export async function expectNoteOffScreen(page: Page): Promise<void> {
	const box = await note(page).boundingBox();
	expect(box).not.toBeNull();
	expect(box?.width).toBeLessThanOrEqual(1);
	expect(box?.height).toBeLessThanOrEqual(1);
}
export const caption = (page: Page, seat: SeatKey): Locator =>
	page.getByTestId(`tile-${seat}`).locator(".tile-caption");

/**
 * Exactly the caption `text`, "label" or "label · status". The network quality is not in the caption: it is a bar
 * beside the tile (src/ui/table.ts).
 */
export function exactCaption(text: string): RegExp {
	return new RegExp(`^${escapeRegExp(text)}$`);
}

const escapeRegExp = (text: string): string =>
	text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/**
 * A call control of the table, not a button in a call dialog.
 */
const control = (page: Page, name: string): Locator =>
	page
		.getByRole("button", { name, exact: true })
		.and(
			page.locator(
				":not([data-testid=call-invite] *, [data-testid=call-confirm] *, [data-testid=call-request] *)",
			),
		);
export const toggle = (page: Page, name: string): Locator =>
	control(page, name);
export const joinButton = (page: Page): Locator => control(page, "Join call");
export const leaveButton = (page: Page): Locator => control(page, "Leave call");
export const rejoinButton = (page: Page): Locator =>
	control(page, "Rejoin the call");

export const callConfirmButton = (
	page: Page,
	name: "Join call" | "Rejoin the call" | "Leave call",
): Locator =>
	page.getByTestId("call-confirm").getByRole("button", { name, exact: true });

export async function joinCall(page: Page): Promise<void> {
	await joinButton(page).click();
	await callConfirmButton(page, "Join call").click();
}

export async function rejoinCall(page: Page): Promise<void> {
	await rejoinButton(page).click();
	await callConfirmButton(page, "Rejoin the call").click();
}

export async function leaveCall(page: Page): Promise<void> {
	await leaveButton(page).click();
	await callConfirmButton(page, "Leave call").click();
}

/** The four call switches by accessible name, with the way and the medium that each one sets. */
const SWITCHES = [
	["Send mic audio", "send", "audio"],
	["Hear others: receive audio", "receive", "audio"],
	["Send camera video", "send", "video"],
	["See cameras: receive video", "receive", "video"],
] as const;

/**
 * Sets the switches to the named mode (src/call/policy.ts PRESETS). Outside the call the switches choose what
 * Join starts with. A compact page shows no video switches, so its mode must keep video off.
 */
export async function setSwitches(page: Page, mode: string): Promise<void> {
	const preset = PRESETS.find((candidate) => candidate.label === mode);
	if (preset === undefined) throw new Error(`No call mode is named "${mode}"`);
	await expect(toggle(page, "Hear others: receive audio")).toBeEnabled();
	for (const [name, way, medium] of SWITCHES) {
		const node = toggle(page, name);
		const on = preset.switches[way][medium];
		if ((await node.count()) === 0) {
			if (on)
				throw new Error(
					`"${mode}" needs "${name}", which the page does not show`,
				);
			continue;
		}
		if (((await node.getAttribute("aria-pressed")) === "true") !== on) {
			await expect(node).toBeEnabled();
			await node.click();
		}
		await expect(node).toHaveAttribute("aria-pressed", String(on));
	}
}

/** Sends the camera from the preview that the app shows before it sends the camera (src/ui/camera-setup.ts). */
export async function confirmCamera(page: Page): Promise<void> {
	const preview = page.getByRole("dialog", { name: "Camera preview" });
	await preview
		.getByRole("button", { name: "Send camera", exact: true })
		.click();
	await expect(preview).toBeHidden();
}

/** Sets the switches to the named mode, presses Join and waits until the page is in the call. */
export async function joinWith(page: Page, mode: string): Promise<void> {
	await setSwitches(page, mode);
	await joinCall(page);
	if (
		PRESETS.find((candidate) => candidate.label === mode)?.switches.send.video
	)
		await confirmCamera(page);
	await expect(leaveButton(page)).toBeVisible();
}

/** Advances only the idle deadline without aging the live peer connection. */
export function controlIdleTimer(): void {
	const timers: Window = window;
	const schedule = timers.setTimeout.bind(window);
	const cancel = timers.clearTimeout.bind(window);
	const pending = new Map<number, () => void>();
	timers.setTimeout = (handler, delay, ...args) => {
		const id = schedule(handler, delay, ...args);
		if (delay === 300_000 && typeof handler === "function")
			pending.set(id, () => handler(...args));
		return id;
	};
	timers.clearTimeout = (id) => {
		if (id !== undefined) pending.delete(id);
		cancel(id);
	};
	window.addEventListener("test-call-deadline", () => {
		for (const [id, callback] of [...pending]) {
			window.clearTimeout(id);
			callback();
		}
	});
}

export async function reachIdleDeadline(page: Page): Promise<void> {
	await page.evaluate(() =>
		window.dispatchEvent(new Event("test-call-deadline")),
	);
}
