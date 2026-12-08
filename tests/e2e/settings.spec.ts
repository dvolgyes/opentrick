import { expect, type Locator, type Page, test } from "@playwright/test";

import { Player } from "./player";
import { namePlayers } from "./room";

/* Display preferences remain local and take effect after Save or reload. */

async function openTable(page: Page): Promise<void> {
	await page.goto("/");
	await page.locator('input[name="name-W"]').fill("host west");
	await page.locator('input[name="me"][value="W"]').check();
	await page.getByTestId("create").click();
	await expect(page.getByTestId("table")).toBeVisible();
}

async function openSettings(page: Page): Promise<Locator> {
	await page.getByRole("button", { name: "Settings", exact: true }).click();
	const dialog = page.getByTestId("settings-dialog");
	await expect(dialog).toBeVisible();
	return dialog;
}

async function expectSettingsOrder(dialog: Locator): Promise<void> {
	const content = dialog.getByTestId("settings-content");
	const order = await content.evaluate((node) =>
		[...node.children]
			.filter((child) => child.matches("label, fieldset"))
			.map((child) =>
				child.matches("label")
					? "Language"
					: child.querySelector("legend")?.textContent,
			),
	);
	expect(order).toEqual([
		"Language",
		"Hand point count",
		"Gameplay",
		"Turn display",
		"Appearance",
		"Theme",
		"Board texture",
		"Card texture",
		"Side panel texture",
		"Shadows",
		"Suit and rank font size",
		"Suit colours",
		"Screen orientation",
		"Network",
		"Bot engine",
		"Bot timing",
	]);
	const turn = dialog.getByRole("group", { name: "Turn display" });
	for (const label of [
		"Frame the player whose turn it is to bid",
		"Frame the player whose turn it is to play",
		"Show as text whose turn it is to bid",
		"Show as text whose turn it is to play",
		"Animate the bot during its turn",
		"Show the bidding guide button in the bid box",
		"Show the bot's suggested call in the bid box",
		"Require confirmation before sending a bid",
		"Hide the bid box when it is not your turn",
	])
		await expect(turn.getByLabel(label)).toHaveCount(1);
	const network = dialog.getByRole("group", { name: "Network", exact: true });
	for (const label of [
		"Show the network quality",
		"Show the voice box for a player without video",
		"Check the connection more often",
	])
		await expect(network.getByLabel(label)).toHaveCount(1);
	await expect(
		dialog
			.getByRole("group", { name: "Hand point count" })
			.getByLabel(
				"In the desktop view, show the bidding guide in the side panel during the auction",
			),
	).toHaveCount(1);
}

for (const [form, options] of [
	["desktop", {}],
	[
		"phone",
		{ viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true },
	],
] as const)
	test(`on ${form}, the first table opens Settings by itself until the player saves them`, async ({
		browser,
		baseURL,
	}) => {
		// A browser without stored settings, as at the first play: the other tests start with them.
		const context = await browser.newContext({
			...options,
			baseURL,
			storageState: { cookies: [], origins: [] },
		});
		try {
			const page = await context.newPage();
			const dialog = page.getByTestId("settings-dialog");
			await openTable(page);
			await expect(dialog).toBeVisible();
			await expectSettingsOrder(dialog);
			// Cancel keeps the first run, so the next table screen asks again.
			await dialog.getByRole("button", { name: "Cancel" }).click();
			await expect(dialog).toBeHidden();
			await page.reload();
			await expect(page.getByTestId("table")).toBeVisible();
			await expect(dialog).toBeVisible();
			await dialog.getByRole("button", { name: "Save settings" }).click();
			await expect(dialog).toBeHidden();
			await page.reload();
			await expect(page.getByTestId("table")).toBeVisible();
			await expect(page.getByTestId("table")).toBeVisible();
			await expect(dialog).toBeHidden();
		} finally {
			await context.close();
		}
	});

test("Settings shows the defaults, and Save keeps the choices in this browser after a reload", async ({
	page,
}) => {
	await openTable(page);
	let dialog = await openSettings(page);
	await expectSettingsOrder(dialog);
	await expect(dialog.getByLabel("Language")).toHaveValue("auto");
	await expect(dialog.getByLabel("Corrected Milton HCP")).toBeChecked();
	await expect(dialog.getByLabel("Light", { exact: true })).toBeChecked();
	await expect(dialog.getByLabel("Animate trick collection")).toBeChecked();
	await expect(dialog.getByLabel("Animate played cards")).toBeChecked();
	await expect(
		dialog.getByLabel("Played-card animation duration (seconds)"),
	).toHaveValue("2");
	await expect(dialog.getByLabel("Rotation deviation (degrees)")).toHaveValue(
		"10",
	);
	await expect(
		dialog.getByLabel("Move played cards toward the center (%)"),
	).toHaveValue("25");
	await expect(
		dialog.getByLabel("Show completed trick without animation (seconds)"),
	).toHaveValue("2");
	await expect(
		dialog.getByLabel("Winner highlight pause (seconds)"),
	).toHaveValue("1");
	await expect(
		dialog.getByLabel("Winner highlight pause (seconds)"),
	).toHaveAttribute("min", "0");
	await expect(
		dialog.getByLabel("Winner highlight pause (seconds)"),
	).toHaveAttribute("max", "5");
	await expect(
		dialog.getByLabel("Show Next board button in solo play"),
	).toBeChecked();
	await expect(
		dialog.getByLabel("Automatically start the next board"),
	).not.toBeChecked();
	await expect(dialog.getByLabel("Selenized", { exact: true })).toBeChecked();
	await expect(dialog.getByLabel("XXL", { exact: true })).toBeChecked();
	await expect(
		dialog
			.getByRole("group", { name: "Suit colours" })
			.getByRole("radio")
			.nth(5),
	).toBeChecked();
	for (const group of ["Board texture", "Card texture"])
		await expect(
			dialog.getByRole("group", { name: group }).getByRole("slider"),
		).toHaveAttribute("aria-valuetext", "Medium");
	await expect(
		dialog.getByRole("slider", { name: "Shadow intensity and distance" }),
	).toHaveValue("4");
	// The text takes the --fg token of the palette in use, so the check reads that token rather than a fixed colour.
	// Polls, because the page applies a change of the system preference a moment after emulateMedia returns.
	const showsInk = () =>
		page.evaluate(() => {
			const probe = document.createElement("span");
			probe.style.color = "var(--fg)";
			document.body.append(probe);
			const ink = getComputedStyle(probe).color;
			probe.remove();
			return getComputedStyle(document.body).color === ink;
		});
	await expect.poll(showsInk).toBe(true);
	// The default remains light when the system preference changes.
	await page.emulateMedia({ colorScheme: "dark" });
	await expect(page.locator("html")).toHaveAttribute("data-scheme", "light");
	await expect.poll(showsInk).toBe(true);
	await page.emulateMedia({ colorScheme: "light" });
	await expect.poll(showsInk).toBe(true);
	for (const flag of [
		"Show the points next to the cards",
		"Frame the player whose turn it is to bid",
		"Frame the player whose turn it is to play",
		"Show as text whose turn it is to bid",
		"Show as text whose turn it is to play",
		"Show the network quality",
		"Show the voice box for a player without video",
		"Animate the bot during its turn",
		"In the desktop view, show the bidding guide in the side panel during the auction",
		"Show the bot's suggested call in the bid box",
		"Require confirmation before sending a bid",
		"Hide the bid box when it is not your turn",
		"On a computer with a portrait window, show the mobile view",
	])
		await expect(dialog.getByLabel(flag)).toBeChecked();
	await expect(
		dialog.getByLabel("Show the bidding guide button in the bid box"),
	).not.toBeChecked();
	await expect(
		dialog.getByLabel(
			"On a phone or tablet in landscape, show the desktop view",
		),
	).not.toBeChecked();
	const relayChecks = dialog.getByLabel("Check the connection more often");
	await expect(relayChecks).not.toBeChecked();
	await expect(relayChecks).toHaveAccessibleDescription(
		/network connection is unstable/,
	);

	await dialog.getByLabel("Vienna (7-5-3-1)").check();
	await dialog.getByLabel("Dark", { exact: true }).check();
	await dialog.getByLabel("Solarized", { exact: true }).check();
	await dialog.getByLabel("Frame the player whose turn it is to bid").uncheck();
	await dialog
		.getByLabel("Frame the player whose turn it is to play")
		.uncheck();
	await dialog.getByLabel("Show as text whose turn it is to bid").uncheck();
	await dialog.getByLabel("Show as text whose turn it is to play").uncheck();
	await dialog.getByLabel("Show the points next to the cards").uncheck();
	await dialog.getByLabel("Show the network quality").uncheck();
	await dialog
		.getByLabel("Show the voice box for a player without video")
		.uncheck();
	await dialog.getByLabel("Animate the bot during its turn").uncheck();
	await dialog.getByLabel("Animate trick collection").uncheck();
	await dialog.getByLabel("Animate played cards").uncheck();
	await dialog
		.getByLabel("Played-card animation duration (seconds)")
		.fill("3.5");
	await dialog.getByLabel("Rotation deviation (degrees)").fill("20");
	await dialog.getByLabel("Move played cards toward the center (%)").fill("40");
	await dialog
		.getByLabel("Show completed trick without animation (seconds)")
		.fill("4");
	await dialog.getByLabel("Winner highlight pause (seconds)").fill("1.5");
	await dialog.getByLabel("Automatically start the next board").check();
	await dialog.getByLabel("Show Next board button in solo play").uncheck();
	await dialog
		.getByLabel(
			"In the desktop view, show the bidding guide in the side panel during the auction",
		)
		.uncheck();
	await dialog
		.getByLabel("Show the bot's suggested call in the bid box")
		.uncheck();
	await dialog
		.getByLabel("Show the bidding guide button in the bid box")
		.check();
	await dialog
		.getByLabel("Hide the bid box when it is not your turn")
		.uncheck();
	await dialog
		.getByLabel("Require confirmation before sending a bid")
		.uncheck();
	await relayChecks.check();
	await dialog
		.getByLabel("On a phone or tablet in landscape, show the desktop view")
		.check();
	await dialog
		.getByLabel("On a computer with a portrait window, show the mobile view")
		.uncheck();
	const times = [
		["Minimum card time (seconds)", "3"],
		["Minimum bid time (seconds)", "4"],
		["Pause after auction (seconds)", "6"],
		["Card thinking budget (seconds)", "2"],
	] as const;
	for (const [label, value] of times)
		await dialog.getByLabel(label).fill(value);

	await dialog.getByRole("button", { name: "Save settings" }).click();
	await expect(dialog).toBeHidden();
	// The text turns to the bright base2 of Solarized dark at once, although the system prefers light.
	await expect(page.locator("body")).toHaveCSS("color", "rgb(238, 232, 213)");
	expect(
		await page.evaluate(() =>
			Object.keys(localStorage)
				.filter((name) => name.startsWith("opentrick.settings."))
				.sort(),
		),
	).toEqual([
		"opentrick.settings.auction-pause-ms",
		"opentrick.settings.baize-strength",
		"opentrick.settings.bid-confirmation",
		"opentrick.settings.bid-turn-frame",
		"opentrick.settings.bid-turn-text",
		"opentrick.settings.bidder",
		"opentrick.settings.bot-animation",
		"opentrick.settings.bot-bid-delay-ms",
		"opentrick.settings.bot-bid-hint",
		"opentrick.settings.bot-card-delay-ms",
		"opentrick.settings.bot-chat",
		"opentrick.settings.card-hover-duration-ms",
		"opentrick.settings.card-play-animation",
		"opentrick.settings.card-play-center-percent",
		"opentrick.settings.card-play-duration-ms",
		"opentrick.settings.card-play-rotation-degrees",
		"opentrick.settings.card-points",
		"opentrick.settings.chat-display-ms",
		"opentrick.settings.guide-button",
		"opentrick.settings.guide-panel",
		"opentrick.settings.hide-bid-box-when-waiting",
		"opentrick.settings.landscape-desktop",
		"opentrick.settings.network-quality",
		"opentrick.settings.override-reduced-motion",
		"opentrick.settings.panel-texture",
		"opentrick.settings.paper-strength",
		"opentrick.settings.play-time-ms",
		"opentrick.settings.play-turn-frame",
		"opentrick.settings.play-turn-text",
		"opentrick.settings.points",
		"opentrick.settings.portrait-mobile",
		"opentrick.settings.relay-checks",
		"opentrick.settings.scheme",
		"opentrick.settings.shadow-strength",
		"opentrick.settings.solo-auto-advance",
		"opentrick.settings.solo-next-board",
		"opentrick.settings.suit-colors",
		"opentrick.settings.suit-font-size",
		"opentrick.settings.theme-style",
		"opentrick.settings.trick-animation",
		"opentrick.settings.trick-display-ms",
		"opentrick.settings.trick-winner-pause-ms",
		"opentrick.settings.video-quality",
		"opentrick.settings.voicebox",
	]);

	await page.reload();
	await expect(page.getByTestId("table")).toBeVisible();
	await expect(page.locator("body")).toHaveCSS("color", "rgb(238, 232, 213)");
	dialog = await openSettings(page);
	await expect(dialog.getByLabel("Vienna (7-5-3-1)")).toBeChecked();
	await expect(dialog.getByLabel("Dark", { exact: true })).toBeChecked();
	await expect(dialog.getByLabel("Solarized", { exact: true })).toBeChecked();
	await expect(
		dialog.getByLabel("Show the points next to the cards"),
	).not.toBeChecked();
	await expect(
		dialog.getByLabel("Frame the player whose turn it is to bid"),
	).not.toBeChecked();
	for (const label of [
		"Frame the player whose turn it is to play",
		"Show as text whose turn it is to bid",
		"Show as text whose turn it is to play",
		"On a computer with a portrait window, show the mobile view",
	])
		await expect(dialog.getByLabel(label)).not.toBeChecked();
	await expect(
		dialog.getByLabel(
			"On a phone or tablet in landscape, show the desktop view",
		),
	).toBeChecked();
	for (const [label, value] of times)
		await expect(dialog.getByLabel(label)).toHaveValue(value);
	await expect(dialog.getByLabel("Show the network quality")).not.toBeChecked();
	await expect(
		dialog.getByLabel("Show the voice box for a player without video"),
	).not.toBeChecked();
	await expect(
		dialog.getByLabel("Animate the bot during its turn"),
	).not.toBeChecked();
	await expect(dialog.getByLabel("Animate trick collection")).not.toBeChecked();
	await expect(dialog.getByLabel("Animate played cards")).not.toBeChecked();
	await expect(
		dialog.getByLabel("Played-card animation duration (seconds)"),
	).toHaveValue("3.5");
	await expect(dialog.getByLabel("Rotation deviation (degrees)")).toHaveValue(
		"20",
	);
	await expect(
		dialog.getByLabel("Move played cards toward the center (%)"),
	).toHaveValue("40");
	await expect(
		dialog.getByLabel("Show completed trick without animation (seconds)"),
	).toHaveValue("4");
	await expect(
		dialog.getByLabel("Winner highlight pause (seconds)"),
	).toHaveValue("1.5");
	await expect(
		dialog.getByLabel("Show Next board button in solo play"),
	).not.toBeChecked();
	await expect(
		dialog.getByLabel("Automatically start the next board"),
	).toBeChecked();
	await expect(
		dialog.getByLabel(
			"In the desktop view, show the bidding guide in the side panel during the auction",
		),
	).not.toBeChecked();
	await expect(
		dialog.getByLabel("Show the bot's suggested call in the bid box"),
	).not.toBeChecked();
	await expect(
		dialog.getByLabel("Show the bidding guide button in the bid box"),
	).toBeChecked();
	await expect(
		dialog.getByLabel("Hide the bid box when it is not your turn"),
	).not.toBeChecked();
	await expect(
		dialog.getByLabel("Require confirmation before sending a bid"),
	).not.toBeChecked();
	await expect(
		dialog.getByLabel("Check the connection more often"),
	).toBeChecked();

	// Cancel keeps the stored choices.
	await dialog.getByLabel("Other", { exact: true }).check();
	await dialog.getByRole("button", { name: "Cancel" }).click();
	dialog = await openSettings(page);
	await expect(dialog.getByLabel("Vienna (7-5-3-1)")).toBeChecked();
});

test("hiding the solo next-board button requires automatic advance", async ({
	page,
}) => {
	await openTable(page);
	const dialog = await openSettings(page);
	await dialog.getByLabel("Show Next board button in solo play").uncheck();
	await dialog.getByRole("button", { name: "Save settings" }).click();
	await expect(dialog).toBeVisible();
	await expect(dialog.locator('p[role="status"]')).toContainText(
		"Turn on automatic advance",
	);
	await dialog.getByLabel("Automatically start the next board").check();
	await dialog.getByRole("button", { name: "Save settings" }).click();
	await expect(dialog).toBeHidden();
});

for (const [layout, viewport] of [
	["desktop", { width: 1280, height: 800 }],
	["phone", { width: 390, height: 844 }],
] as const) {
	test(`board texture slider saves and restores its four levels on ${layout}`, async ({
		page,
	}) => {
		await page.setViewportSize(viewport);
		await openTable(page);
		let dialog = await openSettings(page);
		let slider = dialog
			.getByRole("group", { name: "Board texture" })
			.getByRole("slider", { name: "Texture strength" });
		await expect(slider).toHaveValue("2");
		await expect(slider).toHaveAttribute("aria-valuetext", "Medium");
		await slider.focus();
		await page.keyboard.press("Home");
		await expect(slider).toHaveAttribute("aria-valuetext", "Off");
		await page.keyboard.press("ArrowRight");
		await expect(slider).toHaveAttribute("aria-valuetext", "Mild");
		await page.keyboard.press("End");
		await expect(slider).toHaveAttribute("aria-valuetext", "Strong");
		await expect(page.locator("html")).toHaveAttribute(
			"data-baize-strength",
			"medium",
		);
		await dialog.getByRole("button", { name: "Save settings" }).click();
		await expect(page.locator("html")).toHaveAttribute(
			"data-baize-strength",
			"strong",
		);
		await page.reload();
		dialog = await openSettings(page);
		slider = dialog
			.getByRole("group", { name: "Board texture" })
			.getByRole("slider", { name: "Texture strength" });
		await expect(slider).toHaveValue("3");
		await slider.focus();
		await page.keyboard.press("Home");
		await expect(slider).toHaveAttribute("aria-valuetext", "Off");
		await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
		await expect(page.locator("html")).toHaveAttribute(
			"data-baize-strength",
			"strong",
		);
		dialog = await openSettings(page);
		slider = dialog
			.getByRole("group", { name: "Board texture" })
			.getByRole("slider", { name: "Texture strength" });
		await slider.focus();
		await page.keyboard.press("Home");
		await dialog.getByRole("button", { name: "Save settings" }).click();
		await expect(page.locator("html")).toHaveAttribute(
			"data-baize-strength",
			"off",
		);
	});

	test(`card texture slider saves and restores its four levels on ${layout}`, async ({
		page,
	}) => {
		await page.setViewportSize(viewport);
		await openTable(page);
		let dialog = await openSettings(page);
		let slider = dialog
			.getByRole("group", { name: "Card texture" })
			.getByRole("slider", { name: "Texture strength" });
		await expect(slider).toHaveValue("2");
		await expect(slider).toHaveAttribute("aria-valuetext", "Medium");
		await slider.focus();
		await page.keyboard.press("Home");
		await expect(slider).toHaveAttribute("aria-valuetext", "Off");
		await page.keyboard.press("ArrowRight");
		await expect(slider).toHaveAttribute("aria-valuetext", "Mild");
		await page.keyboard.press("End");
		await expect(slider).toHaveAttribute("aria-valuetext", "Strong");
		await dialog.getByRole("button", { name: "Save settings" }).click();
		await expect(page.locator("html")).toHaveAttribute(
			"data-paper-strength",
			"strong",
		);
		await page.reload();
		dialog = await openSettings(page);
		slider = dialog
			.getByRole("group", { name: "Card texture" })
			.getByRole("slider", { name: "Texture strength" });
		await expect(slider).toHaveValue("3");
		await slider.focus();
		await page.keyboard.press("Home");
		await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
		await expect(page.locator("html")).toHaveAttribute(
			"data-paper-strength",
			"strong",
		);
		dialog = await openSettings(page);
		slider = dialog
			.getByRole("group", { name: "Card texture" })
			.getByRole("slider", { name: "Texture strength" });
		await slider.focus();
		await page.keyboard.press("Home");
		await dialog.getByRole("button", { name: "Save settings" }).click();
		await expect(page.locator("html")).toHaveAttribute(
			"data-paper-strength",
			"off",
		);
	});

	test(`shadow slider saves and restores five levels on ${layout}`, async ({
		page,
	}) => {
		await page.setViewportSize(viewport);
		await openTable(page);
		let dialog = await openSettings(page);
		let slider = dialog.getByRole("slider", {
			name: "Shadow intensity and distance",
		});
		await expect(slider).toHaveValue("4");
		await expect(slider).toHaveAttribute("aria-valuetext", "100%");
		await slider.focus();
		await page.keyboard.press("Home");
		for (const value of ["0%", "25%", "50%", "75%", "100%"]) {
			await expect(slider).toHaveAttribute("aria-valuetext", value);
			if (value !== "100%") await page.keyboard.press("ArrowRight");
		}
		await page.keyboard.press("Home");
		await page.keyboard.press("ArrowRight");
		await page.keyboard.press("ArrowRight");
		await dialog.getByRole("button", { name: "Save settings" }).click();
		await expect(page.locator("html")).toHaveAttribute(
			"data-shadow-strength",
			"2",
		);
		await page.reload();
		dialog = await openSettings(page);
		slider = dialog.getByRole("slider", {
			name: "Shadow intensity and distance",
		});
		await expect(slider).toHaveValue("2");
		await slider.focus();
		await page.keyboard.press("Home");
		await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
		await expect(page.locator("html")).toHaveAttribute(
			"data-shadow-strength",
			"2",
		);
		dialog = await openSettings(page);
		slider = dialog.getByRole("slider", {
			name: "Shadow intensity and distance",
		});
		await slider.focus();
		await page.keyboard.press("Home");
		await dialog.getByRole("button", { name: "Save settings" }).click();
		await expect(page.locator("html")).toHaveAttribute(
			"data-shadow-strength",
			"0",
		);
	});
}

/** The spread of the brightness in the right column, in the empty thread below the panel's controls: 0 on a plain colour. */
async function panelGrain(page: Page): Promise<number> {
	const box = await page.getByTestId("chat-thread").boundingBox();
	if (!box) throw new Error("the right panel is not shown");
	const shot = await page.screenshot({
		clip: {
			x: box.x + 10,
			y: box.y + box.height - 50,
			width: box.width - 20,
			height: 40,
		},
	});
	return page.evaluate(async (data) => {
		const image = new Image();
		image.src = `data:image/png;base64,${data}`;
		await image.decode();
		const canvas = document.createElement("canvas");
		canvas.width = image.naturalWidth;
		canvas.height = image.naturalHeight;
		const context = canvas.getContext("2d");
		if (!context) throw new Error("canvas unavailable");
		context.drawImage(image, 0, 0);
		const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
		const light: number[] = [];
		for (let index = 0; index < pixels.length; index += 4)
			light.push(
				0.2126 * (pixels[index] ?? 0) +
					0.7152 * (pixels[index + 1] ?? 0) +
					0.0722 * (pixels[index + 2] ?? 0),
			);
		const mean = light.reduce((sum, value) => sum + value, 0) / light.length;
		return Math.sqrt(
			light.reduce((sum, value) => sum + (value - mean) ** 2, 0) / light.length,
		);
	}, shot.toString("base64"));
}

test("the desktop right panel has the paper texture in the light appearance until the setting turns it off", async ({
	page,
}) => {
	await page.setViewportSize({ width: 1280, height: 800 });
	await page.addInitScript(() =>
		localStorage.setItem("opentrick.settings.scheme", "light"),
	);
	await openTable(page);
	// The tile loads after the page, so the checks wait for it.
	await expect.poll(() => panelGrain(page)).toBeGreaterThan(1);

	let dialog = await openSettings(page);
	const texture = dialog.getByLabel("Paper texture in the light appearance");
	await expect(texture).toBeChecked();
	await texture.uncheck();
	await dialog.getByRole("button", { name: "Save settings" }).click();
	await expect(dialog).toBeHidden();
	await expect.poll(() => panelGrain(page)).toBeLessThan(0.5);

	// The dark appearance keeps its plain panel, although the setting is on.
	dialog = await openSettings(page);
	await texture.check();
	await dialog.getByLabel("Dark", { exact: true }).check();
	await dialog.getByRole("button", { name: "Save settings" }).click();
	await expect(dialog).toBeHidden();
	await expect.poll(() => panelGrain(page)).toBeLessThan(0.5);

	await page.reload();
	await expect(page.getByTestId("table")).toBeVisible();
	dialog = await openSettings(page);
	await expect(texture).toBeChecked();
	await dialog.getByLabel("Light", { exact: true }).check();
	await dialog.getByRole("button", { name: "Save settings" }).click();
	await expect(dialog).toBeHidden();
	await expect.poll(() => panelGrain(page)).toBeGreaterThan(1);
});

test("earlier middle texture choices keep the same appearance", async ({
	page,
}) => {
	await page.addInitScript(() => {
		localStorage.setItem("opentrick.settings.baize-strength", "normal");
		localStorage.setItem("opentrick.settings.paper-strength", "visible");
	});
	await openTable(page);
	await expect(page.locator("html")).toHaveAttribute(
		"data-baize-strength",
		"medium",
	);
	await expect(page.locator("html")).toHaveAttribute(
		"data-paper-strength",
		"medium",
	);
	const dialog = await openSettings(page);
	for (const group of ["Board texture", "Card texture"])
		await expect(
			dialog.getByRole("group", { name: group }).getByRole("slider"),
		).toHaveAttribute("aria-valuetext", "Medium");
	await dialog.getByRole("button", { name: "Save settings" }).click();
	expect(
		await page.evaluate(() => [
			localStorage.getItem("opentrick.settings.baize-strength"),
			localStorage.getItem("opentrick.settings.paper-strength"),
		]),
	).toEqual(["medium", "medium"]);
});

test("suit colours offer nine previews, apply on Save, and survive reload", async ({
	page,
}) => {
	await openTable(page);
	let dialog = await openSettings(page);
	const group = dialog.getByRole("group", { name: "Suit colours" });
	await expect(group.getByRole("radio")).toHaveCount(9);
	await expect(group.getByRole("radio").nth(5)).toBeChecked();
	await expect(group.getByRole("radio").nth(5)).toHaveAccessibleName(
		"Set 6: clubs Green, diamonds Orange, hearts Red, spades Black",
	);
	await group.getByRole("radio").nth(0).check();
	await dialog.getByRole("button", { name: "Save settings" }).click();
	await expect(page.locator("html")).toHaveAttribute(
		"data-suit-colors",
		"standard",
	);
	dialog = await openSettings(page);
	await dialog
		.getByRole("group", { name: "Suit colours" })
		.getByRole("radio")
		.nth(5)
		.check();
	await dialog.getByRole("button", { name: "Save settings" }).click();
	await expect(page.locator("html")).toHaveAttribute(
		"data-suit-colors",
		"green-orange",
	);
	await page.reload();
	dialog = await openSettings(page);
	await expect(
		dialog
			.getByRole("group", { name: "Suit colours" })
			.getByRole("radio")
			.nth(5),
	).toBeChecked();
	await dialog
		.getByRole("group", { name: "Suit colours" })
		.getByRole("radio")
		.nth(1)
		.check();
	await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
	await expect(page.locator("html")).toHaveAttribute(
		"data-suit-colors",
		"green-orange",
	);
});

test("suit and rank size offers all six labels, applies on Save and survives reload", async ({
	page,
}) => {
	await openTable(page);
	let dialog = await openSettings(page);
	const group = dialog.getByRole("group", {
		name: "Suit and rank font size",
		exact: true,
	});
	await expect(group.getByRole("radio")).toHaveCount(6);
	for (const label of ["S", "M", "L", "XL", "XXL", "XXXL"])
		await expect(group.getByLabel(label, { exact: true })).toBeVisible();
	await expect(group.getByLabel("XXL", { exact: true })).toBeChecked();
	await group.getByLabel("XXXL", { exact: true }).check();
	await dialog.getByRole("button", { name: "Save settings" }).click();
	await expect(page.locator("html")).toHaveAttribute(
		"data-suit-font-size",
		"XXXL",
	);
	await page.reload();
	dialog = await openSettings(page);
	await expect(dialog.getByLabel("XXXL", { exact: true })).toBeChecked();
	await expect(page.locator("html")).toHaveAttribute(
		"data-suit-font-size",
		"XXXL",
	);
	await dialog.getByLabel("S", { exact: true }).check();
	await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
	await expect(page.locator("html")).toHaveAttribute(
		"data-suit-font-size",
		"XXXL",
	);
});

test("Settings switches language and restores the browser language", async ({
	page,
}) => {
	await openTable(page);
	const dialog = await openSettings(page);
	await dialog.getByLabel("Language").selectOption("de");
	await dialog.getByRole("button", { name: "Save settings" }).click();
	await expect(page.locator("html")).toHaveAttribute("lang", "de");
	await page
		.getByRole("button", { name: "Einstellungen", exact: true })
		.click();
	await dialog.getByLabel("Sprache", { exact: true }).selectOption("auto");
	await dialog.getByRole("button", { name: "Einstellungen speichern" }).click();
	await expect(page.locator("html")).toHaveAttribute("lang", "en");
	await expect((await openSettings(page)).getByLabel("Language")).toHaveValue(
		"auto",
	);
});

for (const [key, language] of [
	["opentrick.settings.scheme", false],
	["opentrick.locale", true],
] as const)
	test(`Settings keeps the edits open when the browser rejects ${key}`, async ({
		page,
	}) => {
		await page.addInitScript((rejectedKey) => {
			const setItem = Storage.prototype.setItem;
			let rejected = false;
			Storage.prototype.setItem = function (key, value) {
				if (this === localStorage && key === rejectedKey && !rejected) {
					rejected = true;
					throw new DOMException("Storage is full", "QuotaExceededError");
				}
				setItem.call(this, key, value);
			};
		}, key);
		await openTable(page);
		const dialog = await openSettings(page);
		await dialog.getByLabel("Dark", { exact: true }).check();
		if (language) await dialog.getByLabel("Language").selectOption("de");
		const save = dialog.getByRole("button", { name: "Save settings" });
		await save.click();
		await expect(
			dialog.getByText("This browser could not store the settings.", {
				exact: true,
			}),
		).toBeVisible({ timeout: 2_000 });
		await expect(dialog.getByLabel("Dark", { exact: true })).toBeChecked();
		await expect(page.locator("html")).toHaveAttribute("data-scheme", "light");
		await save.click();
		await expect(dialog).toBeHidden();
		await expect(page.locator("html")).toHaveAttribute("data-scheme", "dark");
		if (language)
			await expect(page.locator("html")).toHaveAttribute("lang", "de");
	});

test("turning off played-card animation keeps its duration after reload", async ({
	page,
}) => {
	await openTable(page);
	let dialog = await openSettings(page);
	await dialog.getByLabel("Animate played cards").uncheck();
	await dialog.getByRole("button", { name: "Save settings" }).click();
	await expect(dialog).toBeHidden();
	await page.reload();
	dialog = await openSettings(page);
	await expect(dialog.getByLabel("Animate played cards")).not.toBeChecked({
		timeout: 2_000,
	});
	await expect(
		dialog.getByLabel("Played-card animation duration (seconds)"),
	).toHaveValue("2");
});

test("outgoing video quality is saved locally during a game and Cancel keeps the saved choice", async ({
	page,
}) => {
	await page.goto("/");
	await namePlayers(page, "N", ["E", "S", "W"]);
	await page.getByTestId("create").click();
	await expect(page.getByTestId("table")).toHaveAttribute(
		"data-phase",
		"auction",
	);
	const dialog = await openSettings(page);
	const quality = dialog
		.getByRole("group", { name: "Network", exact: true })
		.getByRole("combobox", { name: "Outgoing video quality", exact: true });
	const save = dialog.getByRole("button", { name: "Save settings" });
	const cancel = dialog.getByRole("button", { name: "Cancel", exact: true });
	await expect(quality.locator("option")).toHaveText(["Low", "Normal", "High"]);
	await expect(quality).toHaveValue("low");
	await quality.selectOption("high");
	await save.click();
	await expect(dialog).toBeHidden();
	await openSettings(page);
	await expect(quality).toHaveValue("high");
	await quality.selectOption("normal");
	await cancel.click();
	await expect(dialog).toBeHidden();
	await openSettings(page);
	await expect(quality).toHaveValue("high");
	await cancel.click();
	await page.reload();
	await openSettings(page);
	await expect(quality).toHaveValue("high");
});

test("Gameplay shows the live browser reduced motion request and keeps the saved choice", async ({
	page,
}) => {
	await page.emulateMedia({ reducedMotion: "reduce" });
	await page.goto("/");
	await namePlayers(page, "N", ["E", "S", "W"]);
	await page.getByTestId("create").click();
	await expect(page.getByTestId("table")).toHaveAttribute(
		"data-phase",
		"auction",
	);
	const dialog = await openSettings(page);
	const gameplay = dialog.getByRole("group", { name: "Gameplay", exact: true });
	const motion = gameplay.getByRole("combobox", {
		name: "Browser reduced motion request:",
		exact: true,
	});
	const requested = gameplay.getByText("status: requested", { exact: true });
	const notRequested = gameplay.getByText("status: not requested", {
		exact: true,
	});
	await expect(motion.locator("option")).toHaveText(["respected", "override"]);
	await expect(motion).toHaveValue("respected");
	await expect(requested).toBeVisible();
	await expect(notRequested).toBeHidden();
	const selectBox = await motion.boundingBox();
	const statusBox = await requested.boundingBox();
	if (!selectBox || !statusBox) throw new Error("Motion control not visible");
	expect(statusBox.x).toBeGreaterThanOrEqual(selectBox.x + selectBox.width);
	expect(statusBox.y).toBeLessThan(selectBox.y + selectBox.height);
	expect(statusBox.y + statusBox.height).toBeGreaterThan(selectBox.y);

	const expectStatusColor = async (status: Locator, token: string) => {
		const [actual, expected] = await status.evaluate((node, token) => {
			const style = getComputedStyle(node);
			const channels = style.color.match(/\d+/g) ?? [];
			const hex = channels.map((channel) =>
				Number(channel).toString(16).padStart(2, "0"),
			);
			return [`#${hex.join("")}`, style.getPropertyValue(token).trim()];
		}, token);
		expect(actual).toBe(expected);
	};
	const save = dialog.getByRole("button", { name: "Save settings" });
	await motion.selectOption("override");
	for (const theme of ["Normal", "Solarized", "Selenized", "Gruvbox"]) {
		for (const scheme of ["Light", "Dark"]) {
			await dialog.getByLabel(theme, { exact: true }).check();
			await dialog.getByLabel(scheme, { exact: true }).check();
			await save.click();
			await expect(dialog).toBeHidden();
			await openSettings(page);
			await expect(motion).toHaveValue("override");

			await page.emulateMedia({ reducedMotion: "reduce" });
			await expect(requested).toBeVisible();
			await expect(notRequested).toBeHidden();
			await expectStatusColor(requested, "--error");

			await page.emulateMedia({ reducedMotion: "no-preference" });
			await expect(notRequested).toBeVisible();
			await expect(requested).toBeHidden();
			await expectStatusColor(notRequested, "--call-green");
			await expect(motion).toHaveValue("override");
		}
	}

	await motion.selectOption("respected");
	await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
	await expect(dialog).toBeHidden();
	await openSettings(page);
	await expect(motion).toHaveValue("override");
	await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
	await page.reload();
	await openSettings(page);
	await expect(motion).toHaveValue("override");
	await expect(notRequested).toBeVisible();
});

test("on a phone, Settings is above the board and its dialog fits the screen", async ({
	browser,
	baseURL,
}) => {
	if (!baseURL) throw new Error("baseURL is not configured");
	const player = await Player.open(browser, baseURL, "phone", {
		viewport: { width: 360, height: 800 },
		isMobile: true,
		hasTouch: true,
	});
	try {
		const page = await player.page("./");
		await page.locator('input[name="name-W"]').fill("host west");
		await page.locator('input[name="me"][value="W"]').check();
		await page.getByTestId("create").click();
		const settings = page.getByRole("button", {
			name: "Settings",
			exact: true,
		});
		await settings.scrollIntoViewIfNeeded();
		await expect(settings).toBeVisible();
		const board = await page.locator(".mobile-auction-board").boundingBox();
		const button = await settings.boundingBox();
		if (!board || !button) throw new Error("the board or Settings has no box");
		expect(button.y + button.height).toBeLessThanOrEqual(board.y);
		await settings.click();
		const dialog = page.getByTestId("settings-dialog");
		await expect(dialog).toBeVisible();
		await expectSettingsOrder(dialog);
		const box = await dialog.boundingBox();
		if (!box) throw new Error("the settings dialog has no box");
		expect(box.x).toBeGreaterThanOrEqual(0);
		expect(box.x + box.width).toBeLessThanOrEqual(360);
		expect(box.y + box.height).toBeLessThanOrEqual(800);
		// The settings scroll above Save and Cancel; the buttons stay at the bottom of the dialog.
		const save = dialog.getByRole("button", { name: "Save settings" });
		const cancel = dialog.getByRole("button", { name: "Cancel" });
		await expect(save).toBeInViewport();
		await expect(cancel).toBeInViewport();
		const content = dialog.getByTestId("settings-content");
		const before = await save.boundingBox();
		const scrolled = await content.evaluate((node) => {
			const room = node.scrollHeight - node.clientHeight;
			node.scrollTop = node.scrollHeight;
			return { room, top: node.scrollTop };
		});
		expect(
			scrolled.room,
			"the settings are taller than the dialog",
		).toBeGreaterThan(100);
		expect(scrolled.top).toBeGreaterThan(100);
		expect(await save.boundingBox()).toEqual(before);
		expect((before?.y ?? 0) + (before?.height ?? 0)).toBeLessThanOrEqual(
			box.y + box.height,
		);
		expect(
			await page.evaluate(
				() => document.documentElement.scrollWidth <= window.innerWidth,
			),
		).toBe(true);
	} finally {
		await player.close();
	}
});

test("the portrait choice gives a portrait window the mobile view, and Save applies a new choice at once", async ({
	page,
}) => {
	await page.setViewportSize({ width: 1280, height: 800 });
	await openTable(page);
	const room = page.locator(".room");
	await expect(room).toHaveAttribute("data-form", "desktop");
	const portraitChoice =
		"On a computer with a portrait window, show the mobile view";

	let dialog = await openSettings(page);
	await dialog.getByLabel(portraitChoice).uncheck();
	await dialog.getByRole("button", { name: "Save settings" }).click();
	await page.setViewportSize({ width: 1000, height: 1200 });
	await expect(room).toHaveAttribute("data-form", "desktop");

	dialog = await openSettings(page);
	await dialog.getByLabel(portraitChoice).check();
	await dialog.getByRole("button", { name: "Save settings" }).click();
	await expect(dialog).toBeHidden();
	await expect(room).toHaveAttribute("data-form", "compact");
});

test("the page starts in the saved theme before its script runs, as the app shows it", async ({
	page,
}) => {
	await page.goto("/");
	const cases = [
		[{}, "light", "selenized", "light"],
		[{}, "dark", "selenized", "light"],
		[
			{ "theme-style": "solarized", scheme: "auto" },
			"dark",
			"solarized",
			"dark",
		],
		[
			{ "theme-style": "solarized", scheme: "light" },
			"dark",
			"solarized",
			"light",
		],
		[{ "theme-style": "normal", scheme: "dark" }, "light", "normal", "dark"],
		[
			{ "theme-style": "<b>x</b>", scheme: "dim" },
			"dark",
			"selenized",
			"light",
		],
	] as const;
	for (const [stored, system, theme, scheme] of cases) {
		await page.emulateMedia({ colorScheme: system });
		await page.evaluate((values) => {
			localStorage.clear();
			for (const [name, value] of Object.entries(values))
				localStorage.setItem(`opentrick.settings.${name}`, value);
		}, stored);
		const shown = () =>
			page.evaluate(() => [
				document.documentElement.dataset.theme,
				document.documentElement.dataset.scheme,
			]);
		const label = `${JSON.stringify(stored)} with a ${system} system`;
		// Without the app script, only the inline script of index.html can set the palette.
		await page.route("**/*.js", (route) => route.abort());
		await page.reload();
		expect(await shown(), `${label}, before the app runs`).toEqual([
			theme,
			scheme,
		]);
		await page.unroute("**/*.js");
		await page.reload();
		await expect(page.getByTestId("create")).toBeVisible();
		expect(await shown(), `${label}, in the app`).toEqual([theme, scheme]);
	}
});
