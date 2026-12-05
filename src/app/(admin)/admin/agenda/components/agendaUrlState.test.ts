import { describe, expect, it } from "vitest";

import {
	agendaDayParser,
	buildAgendaHref,
	buildSessionHref,
	sanitizeAgendaReturnTo
} from "./agendaUrlState";

describe("agendaDayParser", () => {
	it("lê data válida como dia local (sem deslocar por fuso)", () => {
		const d = agendaDayParser.parse("2026-03-15");
		expect(d?.getFullYear()).toBe(2026);
		expect(d?.getMonth()).toBe(2);
		expect(d?.getDate()).toBe(15);
	});

	it("rejeita formato inválido, data inexistente e vazio", () => {
		expect(agendaDayParser.parse("15/03/2026")).toBeNull();
		expect(agendaDayParser.parse("2026-02-31")).toBeNull();
		expect(agendaDayParser.parse("2026-3-5")).toBeNull();
		expect(agendaDayParser.parse("")).toBeNull();
	});

	it("serializa de volta para yyyy-MM-dd", () => {
		expect(agendaDayParser.serialize(new Date(2026, 5, 9))).toBe("2026-06-09");
	});
});

describe("returnTo", () => {
	it("ida e volta preservam o estado da agenda", () => {
		const href = buildAgendaHref(new Date(2026, 5, 9), "day");
		const sessionHref = buildSessionHref("abc", href);
		const returnTo = new URL(sessionHref, "http://x").searchParams.get(
			"returnTo"
		);
		expect(sanitizeAgendaReturnTo(returnTo)).toBe(
			"/admin/agenda?day=2026-06-09&view=day"
		);
	});

	it("bloqueia destinos externos ou fora da agenda", () => {
		expect(sanitizeAgendaReturnTo("https://evil.com")).toBe("/admin/agenda");
		expect(sanitizeAgendaReturnTo("//evil.com")).toBe("/admin/agenda");
		expect(sanitizeAgendaReturnTo("/admin/agenda/../patients")).toBe(
			"/admin/agenda"
		);
		expect(sanitizeAgendaReturnTo("/admin/agendax")).toBe("/admin/agenda");
		expect(sanitizeAgendaReturnTo(null)).toBe("/admin/agenda");
	});
});
