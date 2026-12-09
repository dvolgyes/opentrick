import { sameAuthority } from "./authority";
import { HOST_LOST_MS } from "./limits";
import type { Binding, Roster } from "./wire";

/**
 * The seat bindings that a page knows from the rosters of its hosts, over a host change.
 *
 * A follower has no roster during a host change, so the bindings of the latest roster stay. A host that just
 * started lists a page only after the page's hello, so its first rosters lack pages that never left the table. The
 * binding of such a seat from the host before stays until the new host lists the seat or the page, for at most
 * HOST_LOST_MS: the time a host gives a silent page. A binding that the same host removes ends at once. The users
 * compare the generation of each binding with the table, which drops the binding of a seat with a new holder.
 */
export class RosterBindings {
	#roster: Roster | null = null;
	#kept: { readonly peers: readonly Binding[]; readonly until: number } | null =
		null;

	/** Takes a roster of the host engine or of the followed host at the monotonic time `now`. */
	take(roster: Roster, now: number): void {
		const last = this.#roster;
		this.#roster = roster;
		let kept =
			this.#kept !== null && now < this.#kept.until ? this.#kept : null;
		if (last !== null && !sameAuthority(last.auth, roster.auth)) {
			kept = {
				peers: [...last.peers, ...(kept?.peers ?? [])],
				until: now + HOST_LOST_MS,
			};
		}
		const peers = (kept?.peers ?? []).filter(
			(old) =>
				!roster.peers.some(
					(binding) => binding.seat === old.seat || binding.peer === old.peer,
				),
		);
		this.#kept =
			kept !== null && peers.length > 0 ? { peers, until: kept.until } : null;
	}

	/** The latest roster with the bindings at the monotonic time `now`. Null before a roster. */
	roster(now: number): Roster | null {
		const roster = this.#roster;
		const kept = this.#kept;
		return roster !== null && kept !== null && now < kept.until
			? { ...roster, peers: [...roster.peers, ...kept.peers] }
			: roster;
	}

	/** The bindings at the monotonic time `now`: those of the latest roster first. */
	at(now: number): readonly Binding[] {
		return this.roster(now)?.peers ?? [];
	}
}
