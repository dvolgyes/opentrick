import { expect, test } from "@playwright/test";
import { LINES } from "../../src/bot/remarks";
import { buildRelayHubs, Player } from "./player";
import {
	CONNECT_MS,
	createRoom,
	expectAllConnected,
	lines,
	NAME,
	pick,
} from "./room";

/** Any greeting that a host bot can say. */
const GREETING = new RegExp(
	LINES.greeting
		.map((line) => line.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
		.join("|"),
);

/**
 * A message to the table appears for a short time where the reader looks: on the sender's tile on the desktop, and
 * in one bubble above the game on a phone. The conversation keeps it. A page that loads the table again does not
 * announce the old messages.
 */
test("a table message shows on the sender's tile and in the phone bubble, then stays only in the conversation", async ({
	browser,
	baseURL,
}) => {
	test.setTimeout(180_000);
	if (!baseURL) throw new Error("baseURL is not configured");
	const rig = { relayHubs: buildRelayHubs() };
	const host = await Player.open(
		browser,
		baseURL,
		"chat-W",
		{ viewport: { width: 1920, height: 1080 } },
		rig,
	);
	const phone = await Player.open(
		browser,
		baseURL,
		"chat-N",
		{ viewport: { width: 390, height: 740 }, hasTouch: true, isMobile: true },
		rig,
	);
	try {
		const w = await host.page("./");
		const link = await createRoom(w, ["E", "S"]);
		const n = await phone.page(link);
		await pick(n, "N");
		await expect(w).toHaveTitle(/\(W, host\)$/);

		const bubble = n.getByTestId("chat-bubble");
		await expect(bubble).toHaveAttribute("data-shown", "false");
		await w.getByTestId("chat-draft").fill("Nicely played!");
		await w.getByTestId("chat-draft").press("Enter");
		await expect(bubble).toHaveAttribute("data-shown", "true", {
			timeout: CONNECT_MS,
		});
		await expect(bubble).toBeVisible();
		await expect(bubble).toContainText("W - player4");
		await expect(bubble).toContainText("to the table");
		await expect(bubble).toContainText("Nicely played!");
		await expect(bubble).toHaveAttribute("data-shown", "false", {
			timeout: 5_000,
		});
		await expect(bubble).toBeHidden();

		await w.getByTestId("chat-draft").press("Escape");
		const tile = w.getByTestId("tile-message-N");
		await expect(tile).toBeHidden();
		const open = n.getByTestId("chat-open");
		await expect(open).toHaveAccessibleName("Conversation, 1 new");
		await open.tap();
		const sheet = n.getByTestId("chat-sheet");
		await expect(sheet).toBeVisible();
		await expect(open).toHaveAccessibleName("Conversation");
		await expect(n.getByTestId("chat-sheet-thread")).toContainText(
			"Nicely played!",
		);
		await expect(n.getByTestId("chat-sheet-draft")).toBeFocused();
		await n.getByTestId("chat-sheet-draft").fill("Thanks, partner");
		await n.getByTestId("chat-sheet-send").tap();
		await expect(sheet).toBeHidden();
		await expect(tile).toBeVisible({ timeout: CONNECT_MS });
		await expect(tile).toHaveText("Thanks, partner");
		await expect(tile).toBeHidden({ timeout: 5_000 });
		await expect(w.getByTestId("chat-thread")).toContainText("Thanks, partner");
		await expect(w.getByTestId("chat-thread")).toContainText("Nicely played!");

		await n.addInitScript(() => {
			const seen: string[] = [];
			new MutationObserver(() => {
				const node = document.querySelector('[data-testid="chat-bubble"]');
				const text = node?.querySelector(".chat-bubble-text")?.textContent;
				if (node?.getAttribute("data-shown") !== "true" || !text) return;
				if (seen.at(-1) !== text) seen.push(text);
				document.documentElement.dataset.bubbleTexts = JSON.stringify(seen);
			}).observe(document, {
				subtree: true,
				childList: true,
				characterData: true,
				attributes: true,
				attributeFilter: ["data-shown"],
			});
		});
		await n.reload();
		await expect(n).toHaveTitle(/\(N\)$/, { timeout: CONNECT_MS });
		await expect(lines(n).filter({ hasNotText: GREETING })).toHaveCount(2, {
			timeout: CONNECT_MS,
		});
		await expectAllConnected(w, true, { timeout: CONNECT_MS });
		await expect(n.getByTestId("send")).toBeEnabled({ timeout: CONNECT_MS });
		await w.getByTestId("chat-draft").fill("Welcome back");
		await w.getByTestId("chat-draft").press("Enter");
		await expect(n.getByTestId("chat-bubble")).toContainText("Welcome back", {
			timeout: CONNECT_MS,
		});
		await expect(n.locator("html")).toHaveAttribute(
			"data-bubble-texts",
			JSON.stringify(["Welcome back"]),
		);
	} finally {
		await host.close();
		await phone.close();
	}
});

/**
 * A whisper goes only to its receiver: the receiver sees it with "to you" and the dashed sign, and the sender's
 * partner, who is at the same table and gets the next room message, never sees it.
 */
test("a whisper reaches only its receiver, and a third player never sees it", async ({
	browser,
	baseURL,
}) => {
	test.setTimeout(180_000);
	if (!baseURL) throw new Error("baseURL is not configured");
	const rig = { relayHubs: buildRelayHubs() };
	const desktop = { viewport: { width: 1920, height: 1080 } };
	const host = await Player.open(browser, baseURL, "whisper-W", desktop, rig);
	const north = await Player.open(browser, baseURL, "whisper-N", desktop, rig);
	const east = await Player.open(browser, baseURL, "whisper-E", desktop, rig);
	try {
		const w = await host.page("./");
		const link = await createRoom(w, ["S"]);
		const n = await north.page(link);
		await pick(n, "N");
		const e = await east.page(link);
		await pick(e, "E");
		await expectAllConnected(w, true, { timeout: CONNECT_MS });

		const draft = w.getByTestId("chat-draft");
		await draft.click();
		const row = w.getByTestId("chat-to");
		const toNorth = row.locator("label", {
			has: w.locator('input[value="N"]'),
		});
		await expect(toNorth).toBeVisible({ timeout: CONNECT_MS });
		await toNorth.click();
		await expect(draft).toBeFocused();
		await expect(draft).toHaveAttribute("placeholder", `Whisper to ${NAME.N}…`);
		await draft.fill("psst, lead a heart");
		await draft.press("Enter");

		const own = w
			.getByTestId("chat-thread")
			.locator(".chat-line", { hasText: "psst, lead a heart" });
		await expect(own).toHaveAttribute("data-audience", "whisper");
		await expect(own).toContainText(`to ${NAME.N}`);
		await expect(own).not.toContainText("Not delivered", {
			timeout: CONNECT_MS,
		});

		const got = n
			.getByTestId("chat-thread")
			.locator(".chat-line", { hasText: "psst, lead a heart" });
		await expect(got).toBeVisible({ timeout: CONNECT_MS });
		await expect(got).toHaveAttribute("data-audience", "whisper");
		await expect(got).toContainText("to you");

		await row.locator("label", { has: w.locator('input[value=""]') }).click();
		await draft.fill("for everyone");
		await draft.press("Enter");
		await expect(e.getByTestId("chat-thread")).toContainText("for everyone", {
			timeout: CONNECT_MS,
		});
		await expect(n.getByTestId("chat-thread")).toContainText("for everyone");
		await expect(e.getByTestId("chat-thread")).not.toContainText("psst");
		await expect(e.locator("body")).not.toContainText("psst");
	} finally {
		await host.close();
		await north.close();
		await east.close();
	}
});

/**
 * The host's bots greet the table. Each browser decides whether it shows bot messages: in Automatic, the desktop
 * shows them and a phone hides them; Off hides them on the desktop too. Players' messages always show.
 */
test("a bot greeting shows on the desktop, not on a phone in Automatic, and not after Off", async ({
	browser,
	baseURL,
}) => {
	test.setTimeout(180_000);
	if (!baseURL) throw new Error("baseURL is not configured");
	const rig = { relayHubs: buildRelayHubs() };
	const host = await Player.open(
		browser,
		baseURL,
		"bot-chat-W",
		{ viewport: { width: 1920, height: 1080 } },
		rig,
	);
	const phone = await Player.open(
		browser,
		baseURL,
		"bot-chat-N",
		{ viewport: { width: 390, height: 740 }, hasTouch: true, isMobile: true },
		rig,
	);
	try {
		const w = await host.page("./");
		const link = await createRoom(w, ["E", "S"]);
		const n = await phone.page(link);
		await pick(n, "N");
		await expectAllConnected(w, true, { timeout: CONNECT_MS });
		const thread = w.getByTestId("chat-thread");
		await expect(thread).toContainText(GREETING, { timeout: CONNECT_MS });
		await expect(lines(n).filter({ hasText: GREETING })).toHaveCount(1, {
			timeout: CONNECT_MS,
		});

		await w.getByTestId("chat-draft").fill("Hello table");
		await w.getByTestId("chat-draft").press("Enter");
		const open = n.getByTestId("chat-open");
		await expect(open).toHaveAccessibleName("Conversation, 1 new", {
			timeout: CONNECT_MS,
		});
		await open.tap();
		const sheet = n.getByTestId("chat-sheet-thread");
		await expect(sheet).toContainText("Hello table");
		await expect(sheet).not.toContainText(GREETING);

		await w.getByTestId("chat-draft").press("Escape");
		await w.getByRole("button", { name: "Settings", exact: true }).click();
		const dialog = w.getByTestId("settings-dialog");
		await dialog.getByLabel("Bot messages").selectOption("off");
		await dialog.getByRole("button", { name: "Save settings" }).click();
		await expect(dialog).toBeHidden();
		await expect(thread).toContainText("Hello table");
		await expect(thread).not.toContainText(GREETING);
	} finally {
		await host.close();
		await phone.close();
	}
});
