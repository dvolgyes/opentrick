import { checkMessageText } from "../game/chat";
import type { Seat } from "../protocol";
import { callTargets } from "./call-transport";
import {
	MAX_WHISPERS,
	WHISPER_ACK_MS,
	WHISPER_WINDOW_MS,
	WHISPERS_PER_WINDOW,
} from "./limits";
import type { Binding, WhisperFrame, WhisperMessage } from "./wire";

/**
 * Whispers: private messages between the pages of two seats. A whisper travels only as an `opentrick-whisper`
 * frame on the WebRTC data channel between the two pages. It never enters the replicated log and never passes
 * the host, so no other page can read it. A page holds its whispers in memory only.
 *
 * The receiver trusts nothing in a frame: the roster names the sender's seat, the receiver's own game state
 * decides whether that seat may whisper to it, and the text passes the check of a room message.
 */

export type WhisperState = "sending" | "delivered" | "not-delivered";

export interface Whisper {
	/** The order among the whispers of this page. */
	readonly id: number;
	readonly from: Seat;
	readonly to: Seat;
	readonly text: string;
	/** The last log entry that this page held when the whisper arrived or was written. */
	readonly after: number;
	readonly state: WhisperState;
}

export interface WhisperRoute {
	/** The latest roster bindings that this page knows. */
	bindings(): readonly Binding[];
	/** Peers with an open data channel to this page. */
	connected(): readonly string[];
	/** The seat and generation that this page holds, or null. */
	self(): { readonly seat: Seat; readonly gen: number } | null;
	send(peer: string, frame: WhisperFrame): void;
	/** Milliseconds of the in-page clock. */
	now(): number;
	/** The sequence number of the last log entry that this page holds. */
	after(): number;
	/** The whisper rule on this page's own game state. */
	allowed(from: Seat, to: Seat): boolean;
	/** The list changed. */
	change(): void;
}

export type WhisperSent =
	| { readonly ok: true }
	| { readonly ok: false; readonly reason: string };

interface Own {
	readonly wire: number;
	sentAt: number;
}

export class Whispers {
	readonly #route: WhisperRoute;
	#list: Whisper[] = [];
	#count = 0;
	#wire: number;
	readonly #own = new Map<number, Own>();
	readonly #seen = new Set<string>();
	readonly #arrivals = new Map<Seat, number[]>();

	/**
	 * `firstId` must be larger than every id that this page used at an earlier table, so in-page time fits. A
	 * receiver tells the whispers of two pages apart by their peers.
	 */
	constructor(route: WhisperRoute, firstId: number) {
		this.#route = route;
		this.#wire = firstId;
	}

	list(): readonly Whisper[] {
		return this.#list;
	}

	/** A page of that seat has an open link to this page. */
	reachable(to: Seat): boolean {
		return this.#target(to) !== undefined;
	}

	send(to: Seat, text: string): WhisperSent {
		const self = this.#route.self();
		if (self === null) return { ok: false, reason: "not-seated" };
		const check = checkMessageText(text);
		if (!check.ok) return check;
		if (!this.#route.allowed(self.seat, to))
			return { ok: false, reason: "not-allowed" };
		if (!this.reachable(to)) return { ok: false, reason: "not-connected" };
		this.#count += 1;
		const wire = this.#wire;
		this.#wire += 1;
		this.#own.set(this.#count, { wire, sentAt: this.#route.now() });
		this.#keep({
			id: this.#count,
			from: self.seat,
			to,
			text: check.text,
			after: this.#route.after(),
			state: "sending",
		});
		this.#transmit(this.#count);
		this.#route.change();
		return { ok: true };
	}

	/**
	 * Sends a whisper that was not delivered once more; the receiver knows a repeat by its number. The rule is
	 * checked again, because a deal can have started since the first send.
	 */
	again(id: number): void {
		const self = this.#route.self();
		const own = this.#own.get(id);
		const whisper = this.#list.find((item) => item.id === id);
		if (!self || !own || whisper?.state !== "not-delivered") return;
		if (!this.#route.allowed(self.seat, whisper.to)) return;
		own.sentAt = this.#route.now();
		this.#set(id, "sending");
		this.#transmit(id);
		this.#route.change();
	}

	receive(peer: string, frame: WhisperFrame): void {
		const self = this.#route.self();
		const binding = this.#route.bindings().find((item) => item.peer === peer);
		if (self === null || binding === undefined) return;
		if (binding.gen !== frame.fromGen || binding.seat === self.seat) return;
		if (frame.to !== self.seat || frame.toGen !== self.gen) return;
		if (frame.k === "whisper-ack") this.#acknowledged(binding.seat, frame.id);
		else this.#arrived(peer, binding, frame);
	}

	/** Marks the whispers that got no acknowledgement in WHISPER_ACK_MS. */
	tick(): void {
		const now = this.#route.now();
		this.#fail((own) => now - own.sentAt >= WHISPER_ACK_MS);
	}

	/** The table closed, so no acknowledgement arrives any more. */
	close(): void {
		this.#fail(() => true);
	}

	#fail(overdue: (own: Own) => boolean): void {
		let changed = false;
		for (const whisper of this.#list) {
			const own = this.#own.get(whisper.id);
			if (whisper.state !== "sending" || !own || !overdue(own)) continue;
			this.#set(whisper.id, "not-delivered");
			changed = true;
		}
		if (changed) this.#route.change();
	}

	#target(to: Seat): { peer: string; gen: number } | undefined {
		const self = this.#route.self();
		if (self === null) return undefined;
		return callTargets(
			this.#route.bindings(),
			this.#route.connected(),
			self.seat,
			to,
		)[0];
	}

	#transmit(id: number): void {
		const self = this.#route.self();
		const own = this.#own.get(id);
		const whisper = this.#list.find((item) => item.id === id);
		const target = whisper && this.#target(whisper.to);
		if (!self || !own || !whisper || !target) return;
		this.#route.send(target.peer, {
			k: "whisper",
			id: own.wire,
			to: whisper.to,
			toGen: target.gen,
			fromGen: self.gen,
			text: whisper.text,
		});
	}

	#acknowledged(from: Seat, wire: number): void {
		for (const whisper of this.#list) {
			if (whisper.to !== from || whisper.state === "delivered") continue;
			if (this.#own.get(whisper.id)?.wire !== wire) continue;
			this.#set(whisper.id, "delivered");
			this.#route.change();
			return;
		}
	}

	/**
	 * Takes a new whisper and acknowledges it. A repeat of a whisper that this page holds gets only the
	 * acknowledgement, whatever the rule says now: its sender shows Not delivered for a whisper that arrived.
	 */
	#arrived(peer: string, binding: Binding, frame: WhisperMessage): void {
		const self = this.#route.self();
		if (self === null) return;
		const key = `${peer}:${frame.id}`;
		if (!this.#seen.has(key)) {
			if (!this.#route.allowed(binding.seat, self.seat)) return;
			const check = checkMessageText(frame.text);
			if (!check.ok || !this.#withinRate(binding.seat)) return;
			this.#seen.add(key);
			if (this.#seen.size > 4 * MAX_WHISPERS)
				for (const oldest of this.#seen) {
					this.#seen.delete(oldest);
					break;
				}
			this.#count += 1;
			this.#keep({
				id: this.#count,
				from: binding.seat,
				to: self.seat,
				text: check.text,
				after: this.#route.after(),
				state: "delivered",
			});
			this.#route.change();
		}
		this.#route.send(peer, {
			k: "whisper-ack",
			id: frame.id,
			to: binding.seat,
			toGen: binding.gen,
			fromGen: self.gen,
		});
	}

	#withinRate(from: Seat): boolean {
		const now = this.#route.now();
		const recent = (this.#arrivals.get(from) ?? []).filter(
			(at) => now - at < WHISPER_WINDOW_MS,
		);
		if (recent.length >= WHISPERS_PER_WINDOW) {
			this.#arrivals.set(from, recent);
			return false;
		}
		this.#arrivals.set(from, [...recent, now]);
		return true;
	}

	#keep(whisper: Whisper): void {
		this.#list = [...this.#list, whisper];
		if (this.#list.length <= MAX_WHISPERS) return;
		const dropped = this.#list.slice(0, -MAX_WHISPERS);
		this.#list = this.#list.slice(-MAX_WHISPERS);
		for (const item of dropped) this.#own.delete(item.id);
	}

	#set(id: number, state: WhisperState): void {
		this.#list = this.#list.map((item) =>
			item.id === id ? { ...item, state } : item,
		);
	}
}
