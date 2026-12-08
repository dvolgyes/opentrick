import { expect, test } from "@playwright/test";
import { mockBotBidding } from "./bot-mock";

test.use({ viewport: { width: 1920, height: 1080 } });

test("the desktop auction shows the point count of the bidding guide above a chat in the bottom quarter", async ({
	page,
}) => {
	await mockBotBidding(page, () => "P");
	await page.goto("/solo/");
	const guide = page.getByTestId("side-guide");
	await expect(guide.locator("h3").first()).toBeVisible();

	const side = await page.locator(".table-side").boundingBox();
	const chat = await page.getByTestId("chat-panel").boundingBox();
	if (!side || !chat) throw new Error("the right column is missing");
	expect(chat.height).toBeCloseTo(side.height / 4, 0);
	expect(chat.y + chat.height).toBeCloseTo(side.y + side.height, 0);

	const content = await guide.locator(".guide-content").boundingBox();
	const count = await guide
		.locator("p", { hasText: "The corrections already include" })
		.boundingBox();
	if (!content || !count) throw new Error("the point count is missing");
	expect(count.y + count.height).toBeLessThanOrEqual(
		content.y + content.height,
	);
	expect(content.y + content.height).toBeLessThanOrEqual(chat.y);
});
