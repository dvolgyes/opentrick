import { afterEach, describe, expect, it, vi } from "vitest";
import "../../src/ui/style.css";
import type { Switches } from "../../src/call/policy";
import { callControls } from "../../src/ui/call-panel";

afterEach(() => document.body.replaceChildren());

const requested = (inCall: boolean) => ({
	available: true as const,
	view: {
		status: "outside" as const,
		canJoin: true,
		form: "desktop" as const,
		media: {
			send: ["audio", "video"] as const,
			receive: ["audio", "video"] as const,
		},
		requested: {
			inCall,
			send: { audio: inCall, video: inCall },
			receive: { audio: inCall, video: false },
		},
		mic: "off" as const,
		camera: "off" as const,
		localVideo: undefined,
		problem: undefined,
		remotes: [],
	},
});

const HOST_SWITCHES: Switches = {
	send: { audio: true, video: false },
	receive: { audio: true, video: true },
};

function setup() {
	const handlers = {
		join: vi.fn(),
		leave: vi.fn(),
		setSwitch: vi.fn(),
		retry: vi.fn(),
	};
	const controls = callControls(handlers, []);
	document.body.append(controls.row, controls.invite);
	const toggle = (way: string, medium: string) =>
		controls.invite
			.querySelector(`.call-toggle[data-way='${way}'][data-medium='${medium}']`)
			?.getAttribute("aria-pressed");
	const press = (selector: string) =>
		controls.invite.querySelector<HTMLButtonElement>(selector)?.click();
	return { handlers, controls, toggle, press };
}

describe("host's call request", () => {
	it("offers Join with the host's switches and joins only on the press", () => {
		const { handlers, controls, toggle, press } = setup();
		controls.render(requested(false));
		controls.propose(HOST_SWITCHES);
		expect(controls.invite.open).toBe(true);
		expect(controls.invite.dataset.testid).toBe("call-request");
		expect(controls.invite.textContent).toContain(
			"The host asks you to join the call with these settings.",
		);
		expect(toggle("send", "audio")).toBe("true");
		expect(toggle("send", "video")).toBe("false");
		expect(toggle("receive", "audio")).toBe("true");
		expect(toggle("receive", "video")).toBe("true");
		controls.render(requested(false));
		expect(handlers.join).not.toHaveBeenCalled();
		expect(handlers.setSwitch).not.toHaveBeenCalled();
		press(".call-join");
		expect(handlers.join).toHaveBeenCalledExactlyOnceWith(HOST_SWITCHES);
		expect(controls.invite.open).toBe(false);
	});

	it("waits until this page is out of the call", () => {
		const { handlers, controls } = setup();
		controls.render(requested(true));
		controls.propose(HOST_SWITCHES);
		expect(controls.invite.open).toBe(false);
		controls.render(requested(false));
		expect(controls.invite.open).toBe(true);
		expect(controls.invite.dataset.testid).toBe("call-request");
		expect(handlers.join).not.toHaveBeenCalled();
	});

	it("replaces an open Join choice and stays closed after Don't join", () => {
		const { handlers, controls, toggle, press } = setup();
		controls.render(requested(false));
		controls.row.querySelector<HTMLButtonElement>(".call-join")?.click();
		expect(controls.invite.dataset.testid).toBe("call-confirm");
		controls.propose(HOST_SWITCHES);
		controls.render(requested(false));
		expect(controls.invite.dataset.testid).toBe("call-request");
		expect(toggle("receive", "video")).toBe("true");
		press(".approval-reject");
		controls.render(requested(false));
		expect(controls.invite.open).toBe(false);
		expect(handlers.join).not.toHaveBeenCalled();
	});

	it("takes the newest switches of a repeated request", () => {
		const { handlers, controls, press } = setup();
		controls.render(requested(false));
		controls.propose(HOST_SWITCHES);
		const newer: Switches = {
			send: { audio: false, video: true },
			receive: { audio: true, video: false },
		};
		controls.propose(newer);
		press(".call-join");
		expect(handlers.join).toHaveBeenCalledExactlyOnceWith(newer);
	});
});
