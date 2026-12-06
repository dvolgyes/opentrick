import type { CallController } from "../call/call";
import type { Medium, Switches } from "../call/policy";
import {
	type CallRecords,
	callRecordFor,
	callRecordPayload,
	callRestore,
	ownCallRecord,
	pendingCallRecords,
} from "../call/record";
import type { JsonObject, Seat } from "../protocol";

/**
 * Restores the holder's media choices. It restores call membership only after a reload that the page forced, and only
 * when the browser already allows the microphone that the record sends; otherwise it offers "Rejoin the call".
 * Outgoing video always returns through the camera preview.
 */

export interface CallMemoryDeps {
	readonly call: CallController;
	readonly tableId: string;
	readonly seat: Seat;
	/** This browser's holder; only a record of this holder is restored. */
	readonly holder: string;
	/** The page reloaded on its own, for example for a newer build, and the call was not left by choice. */
	readonly resume: boolean;
	/** True when the browser gives the device without asking the user. */
	readonly granted: (medium: Medium) => Promise<boolean>;
	/** Stores an own command for sending; true when the outbox has it. */
	readonly send: (payload: JsonObject) => Promise<boolean>;
	/** The rejoin offer changed. */
	readonly changed: () => void;
}

/** What the memory reads from the table. */
export interface CallTable {
	/** Undefined while the table state is not known. */
	readonly records: CallRecords | undefined;
	/** The payloads of this page's own commands that are not in the log yet. */
	readonly outbox: readonly JsonObject[];
}

export class CallMemory {
	readonly #deps: CallMemoryDeps;
	#table: CallTable = { records: undefined, outbox: [] };
	/** An explicit action changed the call, and the change is not stored yet. */
	#dirty = false;
	/** A record is on its way into the outbox. */
	#storing = false;
	/** The restore ran, or the user acted first. */
	#decided = false;
	/** Counts the user's call actions, so a late permission answer never overrides one. */
	#actions = 0;
	#rejoin: Switches | undefined;
	#stopped = false;

	constructor(deps: CallMemoryDeps) {
		this.#deps = deps;
	}

	/** The switches that "Rejoin the call" joins with; undefined when the page does not offer it. */
	get rejoin(): Switches | undefined {
		return this.#rejoin;
	}

	/** Call after the user joined, left or changed a switch, once the call controller has the new status. */
	acted(): void {
		this.#actions += 1;
		this.#decided = true;
		this.#dirty = true;
		if (this.#rejoin !== undefined) {
			this.#rejoin = undefined;
			this.#deps.changed();
		}
		this.#store();
	}

	/**
	 * A bot that the host chose played the seat, so the call ended, and the seat is back. The page stays outside
	 * the call and stores that as an action, because the seat refused the page's commands while the bot played.
	 * A reload then does not join again either.
	 */
	seatReturned(): void {
		this.#actions += 1;
		this.#decided = true;
		this.#dirty = true;
		if (this.#rejoin !== undefined) {
			this.#rejoin = undefined;
			this.#deps.changed();
		}
		this.#store();
	}

	/** The table changed. */
	update(table: CallTable): void {
		this.#table = table;
		this.#store();
		this.#restore();
	}

	stop(): void {
		this.#stopped = true;
	}

	#store(): void {
		const { records, outbox } = this.#table;
		if (!this.#dirty || this.#storing || records === undefined) return;
		const pending = pendingCallRecords(outbox);
		if (pending.length > 0) return;
		this.#dirty = false;
		const { requested, form } = this.#deps.call.view;
		const record = callRecordFor(
			records[this.#deps.seat],
			this.#deps.holder,
			pending,
			requested,
			form,
		);
		if (record === undefined) return;
		this.#storing = true;
		// A record that could not be stored is not retried: the next action stores the status again.
		void this.#deps
			.send(callRecordPayload(this.#deps.tableId, record))
			.then(() => {
				this.#storing = false;
				if (!this.#stopped) this.#store();
			});
	}

	#restore(): void {
		const { call } = this.#deps;
		const { records, outbox } = this.#table;
		if (this.#decided || records === undefined || !call.view.canJoin) return;
		// The page holds its seat, so its replica has every entry up to its own seat claim.
		this.#decided = true;
		const own = ownCallRecord(
			records[this.#deps.seat],
			this.#deps.holder,
			pendingCallRecords(outbox),
		);
		if (own === undefined) return;
		call.restoreSwitches(own.prefs);
		const selection = callRestore(own);
		if (selection !== undefined && this.#deps.resume) {
			const actions = this.#actions;
			const asked = selection.send.audio ? [this.#deps.granted("audio")] : [];
			void Promise.all(asked).then((answers) => {
				if (this.#stopped || actions !== this.#actions) return;
				if (answers.every(Boolean) && call.view.canJoin) call.join(selection);
				if (call.view.requested.inCall) this.acted();
				else this.#offer(selection);
			});
			return;
		}
		if (selection !== undefined) this.#offer(selection);
	}

	/** Offers "Rejoin the call", and stores that the page is outside the call. */
	#offer(selection: Switches): void {
		this.#rejoin = selection;
		this.#dirty = true;
		this.#store();
		this.#deps.changed();
	}
}
