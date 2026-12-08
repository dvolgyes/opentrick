import { afterEach, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import "../../src/ui/style.css";
import { playView, renderView } from "./table-mobile-play-fixtures";

afterEach(async () => {
	document.body.replaceChildren();
	await page.viewport(414, 896);
});

const auctionView = () => ({ ...playView(), phase: "auction" as const });

function parts(root: ParentNode) {
	const fold = root.querySelector<HTMLDetailsElement>(
		"[data-testid='bid-history-fold']",
	);
	const title = fold?.querySelector<HTMLElement>("summary");
	const history = document.querySelector<HTMLElement>(
		"[data-testid='bid-history']",
	);
	if (!fold || !title || !history) throw new Error("bid history is missing");
	return { fold, title, history };
}

it("folds the desktop bidding history when play starts and keeps the player's choice until the next auction", () => {
	const { root, section } = renderView(auctionView(), "desktop");
	const history = document.querySelector<HTMLElement>(
		"[data-testid='bid-history']",
	);
	if (!history) throw new Error("bid history is missing");
	expect(root.contains(history)).toBe(true);
	expect(history.checkVisibility()).toBe(true);
	expect(root.querySelector("[data-testid='bid-history-fold']")).toBeNull();

	section.render(playView());
	const { fold, title } = parts(section.sidebar);
	expect(title.textContent).toBe("Bidding history");
	expect(fold.contains(history)).toBe(true);
	expect(fold.open).toBe(false);
	expect(history.checkVisibility()).toBe(false);

	title.click();
	section.render({ ...playView(), at: 6 });
	expect(fold.open).toBe(true);
	expect(history.checkVisibility()).toBe(true);

	section.render(auctionView());
	expect(root.contains(history)).toBe(true);
	expect(fold.isConnected).toBe(false);
	section.render(playView());
	expect(fold.open).toBe(false);
});

it("scrolls a desktop sidebar taller than the canvas with the mouse wheel", async () => {
	await page.viewport(1920, 1080);
	const { section } = renderView(playView(), "desktop");
	const { sidebar } = section;
	const room = sidebar.parentElement;
	if (!room) throw new Error("room is missing");
	const main = document.createElement("main");
	main.dataset.screen = "table";
	main.dataset.form = "desktop";
	main.append(room);
	document.body.replaceChildren(main);
	const filler = document.createElement("div");
	filler.style.flex = "none";
	filler.style.height = "1200px";
	sidebar.prepend(filler);
	const last = sidebar.querySelector<HTMLElement>(
		"[data-testid='board-history-open']",
	);
	if (!last) throw new Error("History button is missing");
	expect(last.getBoundingClientRect().top).toBeGreaterThan(1080);

	await userEvent.wheel(sidebar, { delta: { y: 3000 } });

	await expect
		.poll(() => last.getBoundingClientRect().bottom)
		.toBeLessThanOrEqual(1081);
	const box = last.getBoundingClientRect();
	expect(
		document.elementFromPoint(
			box.left + box.width / 2,
			box.top + box.height / 2,
		),
	).toBe(last);
});

it("keeps the trick labels and the controls of the desktop sidebar clear of the canvas edge", async () => {
	await page.viewport(1920, 1080);
	const { section } = renderView(playView(), "desktop");
	const room = section.sidebar.parentElement;
	if (!room) throw new Error("room is missing");
	const main = document.createElement("main");
	main.dataset.screen = "table";
	main.dataset.form = "desktop";
	main.append(room);
	document.body.replaceChildren(main);
	const parts = section.sidebar.querySelectorAll<HTMLElement>(
		".count-label, button",
	);
	expect(parts.length).toBeGreaterThan(2);
	for (const part of parts) {
		if (!part.checkVisibility()) continue;
		expect(
			part.getBoundingClientRect().right,
			part.textContent ?? "",
		).toBeLessThanOrEqual(1920 - 8);
	}
});
