import { expect, type Locator, type Page, test } from "@playwright/test";
import { mockBotBidding } from "./bot-mock";

import { Player } from "./player";
import { CONNECT_MS, createRoom, makeCall } from "./room";

/** The bots pass every call and play a random legal card. */
async function mockBots(page: Page): Promise<void> {
	await mockBotBidding(page, () => "P");
}

/** The control is drawn inside the window and is the element under its centre, so a click reaches it. */
async function expectReachable(page: Page, control: Locator): Promise<void> {
	await expect(control).toBeVisible();
	const hit = await control.evaluate((node) => {
		const box = node.getBoundingClientRect();
		const inside =
			box.top >= 0 &&
			box.left >= 0 &&
			box.bottom <= window.innerHeight &&
			box.right <= window.innerWidth;
		const target = document.elementFromPoint(
			box.left + box.width / 2,
			box.top + box.height / 2,
		);
		return { inside, self: target === node || node.contains(target) };
	});
	expect(hit, (await control.textContent()) ?? "").toEqual({
		inside: true,
		self: true,
	});
	expect(page.viewportSize()).toEqual({ width: 1920, height: 1080 });
}

test("a hosting declarer with three bots can play and reach the claim buttons", async ({
	browser,
	baseURL,
}) => {
	if (!baseURL) throw new Error("baseURL is not configured");
	const host = await Player.open(browser, baseURL, "host", {
		viewport: { width: 1920, height: 1080 },
	});
	try {
		const page = await host.page("./");
		await mockBots(page);
		await createRoom(page, ["N", "E", "S"]);
		const table = page.getByTestId("table");
		await expect(table).toHaveAttribute("data-phase", "auction", {
			timeout: CONNECT_MS,
		});

		// North deals; the bots pass, West opens 1♣, and the bots pass it out, so West declares and East is dummy.
		await expect(page.getByTestId("hand-W")).toHaveAttribute(
			"data-turn",
			"true",
			{
				timeout: CONNECT_MS,
			},
		);
		await makeCall(page, "1C");
		await expect(table).toHaveAttribute("data-phase", "play", {
			timeout: CONNECT_MS,
		});

		// North leads; West plays dummy's card, South follows, and West's own card is next.
		const dummy = page.getByTestId("hand-E");
		await expect(dummy.locator("button.card:enabled").first()).toBeVisible({
			timeout: CONNECT_MS,
		});
		await dummy.locator("button.card:enabled").first().click();
		const own = page.getByTestId("hand-W");
		await expect(own).toHaveAttribute("data-turn", "true", {
			timeout: CONNECT_MS,
		});
		await expect(own.locator("button.card:enabled").first()).toBeVisible();
		await expect(page.getByTestId("turn-pill")).toHaveCount(0);

		// With 13 tricks to play, "Claim …" is visible but disabled until five tricks or fewer remain.
		await expectReachable(
			page,
			page.getByRole("button", { name: "Claim all", exact: true }),
		);
		await expect(
			page.getByRole("button", { name: "Claim …", exact: true }),
		).toBeVisible();
		await expect(
			page.getByRole("button", { name: "Claim …", exact: true }),
		).toBeDisabled();
		const undo = page.getByTestId("undo-request");
		await expectReachable(page, undo);
		await undo.click();
		await expect(page.getByTestId("undo-confirm")).toContainText(
			"Ask to undo your last played card?",
		);
		await page.getByTestId("undo-confirm-cancel").click();

		// The sidebar reads top to bottom: the room buttons with Host controls, the folded bidding history, tricks, the
		// controls, and statistics. The bot status is not displayed.
		await expect(page.getByTestId("bid-history")).toBeHidden();
		const parts = {
			hostControls: page.getByTestId("host-controls"),
			bidding: page.getByTestId("bid-history-fold"),
			tricks: page.getByTestId("tricks-panel"),
			claim: page.getByRole("button", { name: "Claim all", exact: true }),
			statistics: page.getByTestId("scores"),
		};
		await expect(page.getByTestId("bot-status")).toBeHidden();
		const tops: Record<string, number> = {};
		for (const [part, locator] of Object.entries(parts)) {
			await expect(locator, part).toBeVisible();
			tops[part] = (await locator.boundingBox())?.y ?? Number.NaN;
		}
		const order = Object.keys(tops).sort(
			(a, b) => (tops[a] ?? 0) - (tops[b] ?? 0),
		);
		expect(order, JSON.stringify(tops)).toEqual(Object.keys(parts));
		expect(host.errors).toEqual([]);
	} finally {
		await host.close();
	}
});

test("disabled bid turn marks still allow bidding and playing dummy", async ({
	browser,
	baseURL,
}) => {
	if (!baseURL) throw new Error("baseURL is not configured");
	const host = await Player.open(browser, baseURL, "host", {
		viewport: { width: 1920, height: 1080 },
	});
	try {
		const page = await host.page("./");
		await mockBots(page);
		await page.evaluate(() => {
			localStorage.setItem("opentrick.settings.bid-turn-text", "0");
			localStorage.setItem("opentrick.settings.bid-turn-frame", "0");
		});
		await createRoom(page, ["N", "E", "S"]);
		const table = page.getByTestId("table");
		const own = page.getByTestId("hand-W");
		await expect(own).toHaveAttribute("data-turn", "true", {
			timeout: CONNECT_MS,
		});
		await expect(table).toHaveAttribute("data-phase", "auction");
		await expect(page.getByTestId("turn-pill")).toHaveCount(0);
		await expect(own).toHaveAttribute("data-turn-frame", "false");
		expect(
			await own.evaluate((node) => getComputedStyle(node).outlineStyle),
		).toBe("none");

		await makeCall(page, "1C");
		await expect(
			page.getByTestId("hand-E").locator("button.card:enabled").first(),
		).toBeVisible({ timeout: CONNECT_MS });
		expect(host.errors).toEqual([]);
	} finally {
		await host.close();
	}
});
