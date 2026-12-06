import { expect, type Locator, type Page, test } from "@playwright/test";
import { installCallProbe, joinWith, leaveButton, panel } from "./call-probe";
import { buildRelayHubs, Player } from "./player";
import { CONNECT_MS, createRoom, pick } from "./room";

/**
 * The host asks a player in the call to join again with the host's switches. The player's call ends at once, and
 * the new call starts only when the player presses Join.
 */

const request = (page: Page): Locator => page.getByTestId("call-request");

test("the host's call request ends the call and offers Join with the host's switches", async ({
	browser,
	baseURL,
}) => {
	test.setTimeout(180_000);
	if (!baseURL) throw new Error("baseURL is not configured");
	const rig = { relayHubs: buildRelayHubs() };
	const host = await Player.open(
		browser,
		baseURL,
		"request-W",
		{ permissions: ["microphone"] },
		rig,
	);
	const north = await Player.open(
		browser,
		baseURL,
		"request-N",
		{ permissions: ["microphone", "camera"] },
		rig,
	);
	const players = [host, north];
	try {
		for (const player of players) await player.addInitScript(installCallProbe);
		const w = await host.page("./");
		const link = await createRoom(w, ["E", "S"]);
		const n = await north.page(link);
		await pick(n, "N");
		await joinWith(n, "Audio only");

		await w.getByTestId("host-controls").click();
		await w.getByTestId("call-request-open").click();
		const dialog = w.getByTestId("call-request-dialog");
		const seats = dialog.getByTestId("call-request-seats");
		await expect(seats.getByRole("checkbox")).toHaveCount(1);
		await expect(seats.getByRole("checkbox")).toBeChecked();
		for (const [name, on] of [
			["Send mic audio", true],
			["Hear others: receive audio", true],
			["Send camera video", false],
			["See cameras: receive video", true],
		] as const)
			expect(await dialog.getByLabel(name).isChecked()).toBe(on);
		await dialog.getByTestId("call-request-send").click();
		await expect(dialog).toBeHidden();
		await expect(w.getByTestId("host-controls-dialog")).toContainText(
			"Asked 1 players to join the call.",
		);

		await expect(request(n)).toBeVisible({ timeout: CONNECT_MS });
		await expect(panel(n)).toHaveAttribute("data-in-call", "false");
		await expect(request(n)).toContainText(
			"The host asks you to join the call with these settings.",
		);
		for (const [name, on] of [
			["Send mic audio", "true"],
			["Hear others: receive audio", "true"],
			["Send camera video", "false"],
			["See cameras: receive video", "true"],
		] as const)
			await expect(
				request(n).getByRole("button", { name, exact: true }),
			).toHaveAttribute("aria-pressed", on);
		await request(n)
			.getByRole("button", { name: "Join call", exact: true })
			.click();
		await expect(request(n)).toBeHidden();
		await expect(leaveButton(n)).toBeVisible({ timeout: CONNECT_MS });
		expect(players.flatMap((player) => player.errors)).toEqual([]);
	} finally {
		for (const player of players) await player.close();
	}
});
