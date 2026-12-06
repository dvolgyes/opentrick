import { expect, test } from "@playwright/test";
import {
	installCallProbe,
	joinWith,
	leaveButton,
	panel,
	rejoinButton,
} from "./call-probe";
import { buildRelayHubs, Player } from "./player";
import { CONNECT_MS, createRoom, pick } from "./room";

/**
 * A reload that the page did not choose by itself keeps the player in the call: after the host's "Reload players",
 * North is back in the call without a press. A reload that the player makes still only offers "Rejoin the call".
 */
test("a forced reload keeps the player in the call, and a manual reload offers Rejoin", async ({
	browser,
	baseURL,
}) => {
	test.setTimeout(180_000);
	if (!baseURL) throw new Error("baseURL is not configured");
	const rig = { relayHubs: buildRelayHubs() };
	const open = (seat: string) =>
		Player.open(
			browser,
			baseURL,
			`forced-reload-${seat}`,
			{ permissions: ["microphone"] },
			rig,
		);
	const host = await open("W");
	const north = await open("N");
	const players = [host, north];
	try {
		for (const player of players) await player.addInitScript(installCallProbe);
		const w = await host.page("./");
		const link = await createRoom(w, ["E", "S"]);
		const n = await north.page(link);
		await pick(n, "N");
		await joinWith(w, "Audio only");
		await joinWith(n, "Audio only");
		const tileN = w.getByTestId("tile-N");
		await expect(tileN).toHaveAttribute("data-call", "connected", {
			timeout: CONNECT_MS,
		});

		await w.getByTestId("host-controls").click();
		const dialog = w.getByTestId("host-controls-dialog");
		const reloaded = n.waitForEvent("load");
		await dialog.getByTestId("reload-players").click();
		await reloaded;
		await expect(leaveButton(n)).toBeVisible({ timeout: CONNECT_MS });
		await expect(panel(n)).toHaveAttribute("data-in-call", "true");
		await expect(rejoinButton(n)).toBeHidden();
		await expect(tileN).toHaveAttribute("data-call", "connected", {
			timeout: CONNECT_MS,
		});

		await n.reload();
		await expect(rejoinButton(n)).toBeVisible({ timeout: CONNECT_MS });
		await expect(panel(n)).toHaveAttribute("data-in-call", "false");
		expect(players.flatMap((player) => player.errors)).toEqual([]);
	} finally {
		for (const player of players) await player.close();
	}
});
