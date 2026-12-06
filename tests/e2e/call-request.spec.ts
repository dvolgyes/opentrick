import { expect, type Locator, type Page, test } from "@playwright/test";
import { installCallProbe, joinWith, leaveButton, panel } from "./call-probe";
import { buildRelayHubs, Player } from "./player";
import { CONNECT_MS, createRoom, pick } from "./room";

/**
 * The host asks players to join the call, each with its own switches. By default only the players outside the call
 * are asked, and the host joins too. A player in the call is asked only when the host selects that seat; that
 * player's call ends at once, and the new call starts only when the player presses Join.
 */

const request = (page: Page): Locator => page.getByTestId("call-request");
const seatBox = (dialog: Locator, seat: string): Locator =>
	dialog.locator(`input[type=checkbox][value=${seat}]`);
const row = (dialog: Locator, seat: string): Locator =>
	dialog.locator(`tr[data-seat=${seat}]`);

const NAMES = [
	"Send mic audio",
	"Hear others: receive audio",
	"Send camera video",
	"See cameras: receive video",
] as const;

/** The four switches in the order of NAMES. */
type Pressed = readonly [boolean, boolean, boolean, boolean];
const DEFAULT: Pressed = [true, true, false, true];
const REMOTE: Pressed = [true, true, false, false];
const ROOM: Pressed = [false, true, false, true];

async function expectSwitches(scope: Locator, pressed: Pressed): Promise<void> {
	for (const [index, name] of NAMES.entries())
		await expect(
			scope.getByRole("button", { name, exact: true }),
		).toHaveAttribute("aria-pressed", String(pressed[index]));
}

async function expectRequest(page: Page, pressed: Pressed): Promise<void> {
	await expect(request(page)).toBeVisible({ timeout: CONNECT_MS });
	await expect(panel(page)).toHaveAttribute("data-in-call", "false");
	await expect(request(page)).toContainText(
		"The host asks you to join the call with these settings.",
	);
	await expectSwitches(request(page), pressed);
}

async function acceptRequest(page: Page): Promise<void> {
	await request(page)
		.getByRole("button", { name: "Join call", exact: true })
		.click();
	await expect(request(page)).toBeHidden();
	await expect(leaveButton(page)).toBeVisible({ timeout: CONNECT_MS });
}

test("the host's call request asks the players outside the call, and ends a call only by choice", async ({
	browser,
	baseURL,
}) => {
	test.setTimeout(240_000);
	if (!baseURL) throw new Error("baseURL is not configured");
	const rig = { relayHubs: buildRelayHubs() };
	const open = (seat: string) =>
		Player.open(
			browser,
			baseURL,
			`request-${seat}`,
			{ permissions: ["microphone"] },
			rig,
		);
	const host = await open("W");
	const north = await open("N");
	const south = await open("S");
	const players = [host, north, south];
	try {
		for (const player of players) await player.addInitScript(installCallProbe);
		const w = await host.page("./");
		const link = await createRoom(w, ["E"]);
		const n = await north.page(link);
		await pick(n, "N");
		const s = await south.page(link);
		await pick(s, "S");
		await joinWith(n, "Audio only");
		await expect(w.locator("[aria-label='In call']:visible")).toHaveCount(1, {
			timeout: CONNECT_MS,
		});

		await w.getByTestId("host-controls").click();
		const hostControls = w.getByTestId("host-controls-dialog");
		const dialog = w.getByTestId("call-request-dialog");
		await w.getByTestId("call-request-open").click();
		await expect(dialog.getByRole("checkbox")).toHaveCount(3);
		await expect(seatBox(dialog, "W")).toBeChecked();
		await expect(seatBox(dialog, "N")).not.toBeChecked();
		await expect(seatBox(dialog, "S")).toBeChecked();
		for (const seat of ["W", "N", "S"])
			await expectSwitches(row(dialog, seat), DEFAULT);
		await row(dialog, "S")
			.getByRole("button", { name: "See cameras: receive video", exact: true })
			.click();
		await expectSwitches(row(dialog, "S"), REMOTE);
		await dialog.getByTestId("call-request-send").click();
		await expect(dialog).toBeHidden();
		await expect(hostControls).toContainText(
			"Asked 1 player to join the call.",
		);
		await hostControls
			.getByRole("button", { name: "Close", exact: true })
			.click();
		await expect(leaveButton(w)).toBeVisible({ timeout: CONNECT_MS });
		await expectRequest(s, REMOTE);
		await expect(request(n)).toBeHidden();
		await expect(leaveButton(n)).toBeVisible();
		await acceptRequest(s);
		await expect(w.getByTestId("tile-S")).toHaveAttribute(
			"data-call",
			"connected",
			{ timeout: CONNECT_MS },
		);

		await w.getByTestId("host-controls").click();
		await w.getByTestId("call-request-open").click();
		await expect(seatBox(dialog, "W")).toHaveCount(0);
		await expect(seatBox(dialog, "N")).not.toBeChecked();
		await expect(seatBox(dialog, "S")).not.toBeChecked();
		await expect(dialog.getByTestId("call-request-send")).toBeDisabled();
		await expectSwitches(row(dialog, "S"), REMOTE);
		await seatBox(dialog, "N").check();
		await row(dialog, "N")
			.getByRole("button", { name: "Send mic audio", exact: true })
			.click();
		await expectSwitches(row(dialog, "N"), ROOM);
		await expect(dialog.getByTestId("call-request-send")).toBeEnabled();
		await dialog.getByTestId("call-request-send").click();
		await expectRequest(n, ROOM);
		await expect(request(s)).toBeHidden();
		await expect(leaveButton(s)).toBeVisible();
		await acceptRequest(n);
		await expect(leaveButton(w)).toBeVisible();
		expect(players.flatMap((player) => player.errors)).toEqual([]);
	} finally {
		for (const player of players) await player.close();
	}
});
