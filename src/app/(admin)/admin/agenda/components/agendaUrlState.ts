import { format, isSameDay, isValid, parse } from "date-fns";
import {
	createParser,
	parseAsString,
	parseAsStringLiteral,
	type Options
} from "nuqs";

import type { View } from "react-big-calendar";

export const AGENDA_PATH = "/admin/agenda";
export const AGENDA_RETURN_TO_PARAM = "returnTo";

const DAY_FORMAT = "yyyy-MM-dd";

/**
 * Dia na URL (`yyyy-MM-dd`) como Date local. Evita `parseAsIsoDate`, que
 * devolve meia-noite UTC e desloca o dia no fuso do Brasil.
 * Formato inválido ou data inexistente (2026-02-31) viram `null`.
 */
export const agendaDayParser = createParser<Date>({
	parse: (raw) => {
		const date = parse(raw, DAY_FORMAT, new Date());
		return isValid(date) && format(date, DAY_FORMAT) === raw ? date : null;
	},
	serialize: (date) => format(date, DAY_FORMAT),
	eq: isSameDay
});

export const AGENDA_VIEWS = ["week", "month", "day"] as const satisfies View[];

/**
 * Estado da agenda na URL. `date` e `patientId` são parâmetros legados de
 * entrada (abrem o composer, vêm do dashboard e da lista de pacientes) e são
 * limpos depois de lidos.
 */
export const agendaUrlParsers = {
	day: agendaDayParser,
	view: parseAsStringLiteral(AGENDA_VIEWS),
	date: parseAsString,
	patientId: parseAsString
};

/** Troca de dia/visualização não empilha histórico nem rola a página. */
export const agendaUrlOptions: Options = {
	history: "replace",
	scroll: false
};

/** Link da agenda no estado atual (usado como destino do "voltar"). */
export const buildAgendaHref = (date: Date, view: View): string => {
	const params = new URLSearchParams({
		day: format(date, DAY_FORMAT),
		view
	});
	return `${AGENDA_PATH}?${params.toString()}`;
};

/** Link para o detalhe do agendamento já carregando o retorno à agenda. */
export const buildSessionHref = (
	sessionId: string,
	returnTo: string
): string =>
	`/admin/sessions/${sessionId}?${AGENDA_RETURN_TO_PARAM}=${encodeURIComponent(returnTo)}`;

/**
 * Aceita só caminhos internos da agenda (evita open redirect via `returnTo`).
 * Qualquer outro valor cai no link padrão da agenda.
 */
export const sanitizeAgendaReturnTo = (
	raw: string | null | undefined
): string => {
	if (!raw) return AGENDA_PATH;
	const isAgendaPath =
		raw === AGENDA_PATH || raw.startsWith(`${AGENDA_PATH}?`);
	if (!isAgendaPath || raw.includes("//") || raw.includes("\\")) {
		return AGENDA_PATH;
	}
	return raw;
};
