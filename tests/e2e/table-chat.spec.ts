import { expect, test } from "@playwright/test";
import { buildRelayHubs, Player } from "./player";
import {
	CONNECT_MS,
	createRoom,
	expectAllConnected,
	lines,
	pick,
} from "./room";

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
		await expect(lines(n)).toHaveCount(2, { timeout: CONNECT_MS });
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
