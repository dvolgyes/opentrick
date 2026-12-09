import { expect, it } from "vitest";
import {
	communityGameFragment,
	parseCommunityRoute,
	partyFragment,
} from "../../src/community/link";

const key = "AAAAAAAAAAAAAAAAAAAAAA";
const setup = { open: {}, names: {}, waitMs: 0 };

it("keeps community party and game routes separate from private game links", () => {
	expect(parseCommunityRoute(`#k=${key}`)).toBeUndefined();
	expect(parseCommunityRoute("#community")).toEqual({ kind: "create" });
	expect(
		parseCommunityRoute(partyFragment(key, "member_aaa", ["N", "S"], setup)),
	).toEqual({
		kind: "party",
		key,
		owner: "member_aaa",
		seats: ["N", "S"],
		setup,
	});
	expect(parseCommunityRoute(communityGameFragment(key))).toEqual({
		kind: "game",
		key,
	});
	expect(
		parseCommunityRoute(communityGameFragment(key, undefined, "E")),
	).toEqual({
		kind: "game",
		key,
		seat: "E",
	});
});

it("keeps a personal recovery marker in player URLs but out of invitations", () => {
	const member = "member_aaa";
	expect(
		parseCommunityRoute(partyFragment(key, member, ["N"], setup, member)),
	).toMatchObject({ kind: "party", member });
	expect(parseCommunityRoute(communityGameFragment(key, member))).toEqual({
		kind: "game",
		key,
		member,
	});
	expect(
		parseCommunityRoute(communityGameFragment(key, "member_aaa", "S")),
	).toEqual({ kind: "game", key, member: "member_aaa", seat: "S" });
	expect(
		parseCommunityRoute(partyFragment(key, member, ["N"], setup))?.kind,
	).toBe("party");
	expect(partyFragment(key, member, ["N"], setup)).not.toContain("member=");
	expect(
		parseCommunityRoute(`${communityGameFragment(key)}&member=bad`),
	).toEqual({ kind: "invalid" });
	expect(
		parseCommunityRoute(
			`${communityGameFragment(key, member)}&member=${member}`,
		),
	).toEqual({ kind: "invalid" });
});

it("rejects ambiguous modes, duplicate seats, invalid identities, extra credentials and a missing setup", () => {
	const text = `setup=${encodeURIComponent(JSON.stringify(setup))}`;
	expect(
		parseCommunityRoute(`#community=${key}&owner=member_aaa&seats=NS&${text}`),
	).toMatchObject({ kind: "party" });
	for (const hash of [
		`#community-game=${key}&k=${key}`,
		`#community-game=${key}&community=${key}`,
		`#community=${key}&owner=member_aaa&seats=NN&${text}`,
		`#community=${key}&owner=bad&seats=NS&${text}`,
		`#community=${key}&owner=member_aaa&seats=NX&${text}`,
		`#community=${key}&owner=member_aaa&seats=NS&seats=EW&${text}`,
		`#community=${key}&owner=member_aaa&seats=NS`,
	])
		expect(parseCommunityRoute(hash)).toEqual({ kind: "invalid" });
});

it("preserves friend names and seat choices in invitations and rejects choices on a reserved seat", () => {
	const named = {
		names: { N: "Alice", S: "Bob" },
		open: { E: "bot", W: "both" } as const,
		waitMs: 120_000,
	};
	expect(
		parseCommunityRoute(partyFragment(key, "member_aaa", ["N", "S"], named)),
	).toEqual({
		kind: "party",
		key,
		owner: "member_aaa",
		seats: ["N", "S"],
		setup: named,
	});
	expect(
		parseCommunityRoute(
			partyFragment(key, "member_aaa", ["N", "S"], {
				...named,
				open: { N: "bot" },
			}),
		),
	).toEqual({ kind: "invalid" });
});
