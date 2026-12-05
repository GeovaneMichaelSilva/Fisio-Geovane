"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useQueryStates } from "nuqs";
import { useEffect, useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { Views, type View } from "react-big-calendar";

import OverlapConfirmDialog, {
	type OverlapConflict
} from "@/components/admin/OverlapConfirmDialog";
import ErrorState from "@/components/admin/ErrorState";
import PageHeader from "@/components/admin/PageHeader";
import { Skeleton } from "@/components/ui/Skeleton";
import { useLocalStorageState } from "@/hooks/useLocalStorageState";
import { usePageTitle } from "@/hooks/usePageTitle";
import {
	addDays,
	buildMonthGrid,
	formatMonthLabel,
	formatWeekLabel,
	parseDateString,
	startOfMonth,
	startOfWeekSunday,
	toDateString
} from "@/lib/sessions/agenda";
import {
	sessionCreateSchema,
	type SessionCreateInput,
	type SessionCreateParsed
} from "@/lib/sessions/schema";

import AgendaCalendar from "./components/AgendaCalendar";
import AgendaComposerDialog from "./components/AgendaComposerDialog";
import AgendaHeaderActions from "./components/AgendaHeaderActions";
import AgendaToolbar from "./components/AgendaToolbar";
import RescheduleMoveDialog, {
	type PendingMove
} from "./components/RescheduleMoveDialog";
import { useClinicQuery } from "@/queries/clinicQuery";
import {
	useExternalCalendarEventsQuery,
	useGoogleCalendarStatusQuery
} from "@/queries/googleIntegrationsQuery";
import { usePatientOptionsQuery } from "@/queries/patientQuery";
import {
	useCreateSessionMutation,
	useSessionsRangeQuery,
	useUpdateSessionMutation
} from "@/queries/sessionQuery";
import { useServiceTypesQuery } from "@/queries/serviceTypeQuery";

import { notifyGoogleSync } from "./components/agendaApi";
import {
	AGENDA_VIEWS,
	agendaDayParser,
	agendaUrlOptions,
	agendaUrlParsers,
	buildAgendaHref,
	buildSessionHref
} from "./components/agendaUrlState";
import { externalsToEvents, sessionsToEvents } from "./components/agendaEvents";
import {
	AGENDA_VIEW_STORAGE_KEY,
	parseAgendaView
} from "./components/agendaViewStorage";
import type { FC } from "react";

const AgendaClient: FC = () => {
	usePageTitle("Agenda");
	const router = useRouter();
	const [urlState, setUrlState] = useQueryStates(
		agendaUrlParsers,
		agendaUrlOptions
	);

	/**
	 * Parâmetros de entrada (atalhos do dashboard / lista de pacientes),
	 * lidos uma vez: `date` abre o composer e `patientId` pré-seleciona o paciente.
	 */
	const [entry] = useState(() => ({
		patientId: urlState.patientId ?? "",
		date: urlState.date ?? "",
		anchor:
			urlState.day ?? agendaDayParser.parse(urlState.date ?? "") ?? new Date()
	}));
	const initialPatientId = entry.patientId;
	const initialDate = entry.date;
	const todayStr = toDateString(new Date());

	const { value: storedView, setValue: setStoredView } =
		useLocalStorageState<View>({
			key: AGENDA_VIEW_STORAGE_KEY,
			initialValue: Views.WEEK,
			parse: parseAgendaView
		});

	/** URL manda: o dia e a visualização da URL vencem o padrão/preferência salva. */
	const date = urlState.day ?? entry.anchor;
	const view: View = urlState.view ?? storedView;

	const setDate = (next: Date) => void setUrlState({ day: next });
	const setView = (next: View) => {
		setStoredView(next);
		void setUrlState({ view: next as (typeof AGENDA_VIEWS)[number] });
	};

	const [composerOpen, setComposerOpen] = useState(
		Boolean(initialPatientId || initialDate)
	);
	const [selectedDay, setSelectedDay] = useState(toDateString(entry.anchor));
	const [overlapReason, setOverlapReason] = useState("");
	const [pendingOverlap, setPendingOverlap] = useState(false);
	const [overlapConflicts, setOverlapConflicts] = useState<OverlapConflict[]>(
		[]
	);
	const [patientFilter, setPatientFilter] = useState("");
	const [debouncedPatientQ, setDebouncedPatientQ] = useState("");
	const [pendingMove, setPendingMove] = useState<PendingMove | null>(null);
	const [moveOverlapOpen, setMoveOverlapOpen] = useState(false);
	const [moveOverlapReason, setMoveOverlapReason] = useState("");
	const [moveOverlapConflicts, setMoveOverlapConflicts] = useState<
		OverlapConflict[]
	>([]);

	const form = useForm<SessionCreateInput, unknown, SessionCreateParsed>({
		resolver: zodResolver(sessionCreateSchema),
		defaultValues: {
			patientId: initialPatientId,
			scheduledDate: initialDate || todayStr,
			scheduledTime: "09:00",
			durationMinutes: 50,
			serviceTypeId: "",
			valueBrl: 220,
			allowOverlap: false,
			overlapReason: undefined
		},
		mode: "all"
	});

	/**
	 * Consome os parâmetros de entrada: passa o dia para `day` e limpa
	 * `date`/`patientId`, senão o composer reabriria ao voltar do agendamento.
	 */
	useEffect(() => {
		if (!urlState.date && !urlState.patientId) return;
		void setUrlState({
			day: urlState.day ?? entry.anchor,
			date: null,
			patientId: null
		});
	}, [urlState.date, urlState.patientId, urlState.day, entry.anchor, setUrlState]);

	const range = useMemo(() => {
		if (view === Views.MONTH) {
			const grid = buildMonthGrid(startOfMonth(date));
			return {
				from: toDateString(grid[0]!),
				to: toDateString(grid[41]!)
			};
		}
		if (view === Views.DAY) {
			const day = toDateString(date);
			return { from: day, to: day };
		}
		const sunday = startOfWeekSunday(date);
		return {
			from: toDateString(sunday),
			to: toDateString(addDays(sunday, 6))
		};
	}, [view, date]);

	useEffect(() => {
		const t = setTimeout(() => setDebouncedPatientQ(patientFilter), 250);
		return () => clearTimeout(t);
	}, [patientFilter]);

	const rangeQuery = useSessionsRangeQuery(range.from, range.to);

	const externalQuery = useExternalCalendarEventsQuery(range.from, range.to);

	const patientsQuery = usePatientOptionsQuery(debouncedPatientQ, {
		enabled: composerOpen
	});

	const typesQuery = useServiceTypesQuery();

	const clinicQuery = useClinicQuery();

	const googleQuery = useGoogleCalendarStatusQuery({
		staleTime: 60_000
	});

	const moveSessionId = pendingMove?.session.id ?? "";
	const moveMutation = useUpdateSessionMutation(moveSessionId);

	const events = useMemo(
		() => [
			...sessionsToEvents(rangeQuery.data ?? []),
			...externalsToEvents(externalQuery.data ?? [])
		],
		[rangeQuery.data, externalQuery.data]
	);

	const applyServiceType = (typeId: string) => {
		form.setValue("serviceTypeId", typeId, { shouldValidate: true });
		const t = typesQuery.data?.find((x) => x.id === typeId);
		if (t) {
			form.setValue("durationMinutes", t.defaultDurationMinutes, {
				shouldValidate: true
			});
			form.setValue("valueBrl", Number(t.defaultValueBrl), {
				shouldValidate: true
			});
		}
	};

	const openComposer = (
		dateStr: string,
		timeStr?: string,
		durationMinutesArg?: number
	) => {
		setSelectedDay(dateStr);
		setDate(parseDateString(dateStr));
		setComposerOpen(true);
		setPendingOverlap(false);
		setOverlapReason("");
		setOverlapConflicts([]);
		setPatientFilter("");

		const current = form.getValues();
		let serviceTypeId = current.serviceTypeId;
		let durationMinutes = durationMinutesArg ?? current.durationMinutes;
		let valueBrl = current.valueBrl;

		if (!serviceTypeId && typesQuery.data) {
			const active = typesQuery.data.find((t) => t.isActive);
			if (active) {
				serviceTypeId = active.id;
				if (!durationMinutesArg) {
					durationMinutes = active.defaultDurationMinutes;
				}
				valueBrl = Number(active.defaultValueBrl);
			}
		}
		if (
			(!durationMinutes || Number.isNaN(Number(durationMinutes))) &&
			clinicQuery.data
		) {
			durationMinutes = clinicQuery.data.defaultSessionDurationMinutes;
		}

		form.reset({
			patientId: current.patientId || initialPatientId,
			scheduledDate: dateStr,
			scheduledTime: timeStr || current.scheduledTime || "09:00",
			durationMinutes: Number(durationMinutes) || 50,
			serviceTypeId: serviceTypeId || "",
			valueBrl: Number(valueBrl) || 220,
			allowOverlap: false,
			overlapReason: undefined
		});
	};

	const closeComposer = () => {
		setComposerOpen(false);
		setPendingOverlap(false);
		setOverlapReason("");
		setOverlapConflicts([]);
		setPatientFilter("");
		form.clearErrors();
	};

	const onPatientChange = (id: string) => {
		form.setValue("patientId", id, { shouldValidate: true });
		const p = patientsQuery.data?.find((x) => x.id === id);
		if (p?.preferredServiceTypeId) {
			applyServiceType(p.preferredServiceTypeId);
		}
	};

	useEffect(() => {
		const sub = form.watch((values, { name }) => {
			if (name === "scheduledDate" && values.scheduledDate) {
				setSelectedDay(values.scheduledDate);
			}
		});
		return () => sub.unsubscribe();
	}, [form]);

	const createMutation = useCreateSessionMutation({
		onSuccess: (result) => {
			if (result.kind === "overlap") {
				setOverlapConflicts(result.conflicts);
				setPendingOverlap(true);
				toast.message("Há sobreposição de horário. Confirme o override.");
				return;
			}
			notifyGoogleSync(result.googleSync);
			toast.success("Agendamento criado.", {
				action: {
					label: "Ver",
					onClick: () => {
						router.push(
							buildSessionHref(result.data.id, buildAgendaHref(date, view))
						);
					}
				}
			});
			closeComposer();
		},
		onError: (err: Error) => toast.error(err.message)
	});

	const submitCreate = (allowOverlap: boolean, reason?: string) => {
		form.setValue("allowOverlap", allowOverlap);
		if (allowOverlap) {
			form.setValue("overlapReason", reason?.trim() || "");
		}
		void form.handleSubmit((values) => {
			createMutation.mutate({
				...values,
				allowOverlap,
				overlapReason: allowOverlap ? reason?.trim() : undefined
			});
		})();
	};

	const confirmMove = (allowOverlap: boolean, overlapReasonValue?: string) => {
		if (!pendingMove) return;
		moveMutation.mutate(
			{
				scheduledDate: pendingMove.toDate,
				scheduledTime: pendingMove.toTime,
				durationMinutes: pendingMove.durationMinutes,
				allowOverlap,
				overlapReason: allowOverlap ? overlapReasonValue?.trim() : undefined
			},
			{
				onSuccess: (result) => {
					if (result.kind === "overlap") {
						setMoveOverlapConflicts(result.conflicts);
						setMoveOverlapOpen(true);
						toast.message(
							"Há sobreposição no horário de destino. Confirme o override."
						);
						return;
					}
					notifyGoogleSync(result.googleSync);
					toast.success("Atendimento remarcado.");
					setPendingMove(null);
					setMoveOverlapOpen(false);
					setMoveOverlapReason("");
					setMoveOverlapConflicts([]);
				},
				onError: (err: Error) => toast.error(err.message)
			}
		);
	};

	const selectedPatientId = form.watch("patientId");
	const patientOptions = useMemo(() => {
		const list = patientsQuery.data ?? [];
		if (selectedPatientId && !list.some((p) => p.id === selectedPatientId)) {
			return [
				{
					id: selectedPatientId,
					fullName: "Paciente selecionado",
					preferredServiceTypeId: ""
				},
				...list
			];
		}
		return list;
	}, [patientsQuery.data, selectedPatientId]);

	let headerDescription = `Semana ${formatWeekLabel(startOfWeekSunday(date))}`;
	if (view === Views.MONTH) {
		headerDescription = formatMonthLabel(startOfMonth(date));
	} else if (view === Views.DAY) {
		headerDescription = date.toLocaleDateString("pt-BR", {
			weekday: "long",
			day: "2-digit",
			month: "long"
		});
	}

	const boardReady = !rangeQuery.isLoading && !rangeQuery.isError;

	return (
		<div className="space-y-6">
			<PageHeader
				title="Agenda"
				description={headerDescription}
				actions={
					<AgendaHeaderActions
						googleStatus={googleQuery.data}
						onSchedule={() => openComposer(selectedDay || todayStr)}
					/>
				}
			/>

			<AgendaToolbar
				view={view}
				date={date}
				onViewChange={setView}
				onDateChange={(next) => {
					setDate(next);
					setSelectedDay(toDateString(next));
				}}
				refreshing={
					rangeQuery.isFetching || externalQuery.isFetching
				}
				onRefresh={() => {
					void Promise.all([
						rangeQuery.refetch(),
						externalQuery.refetch()
					]);
				}}
			/>

			<AgendaComposerDialog
				open={composerOpen}
				googleConnected={Boolean(googleQuery.data?.connected)}
				patientFilter={patientFilter}
				debouncedPatientQ={debouncedPatientQ}
				patientsLoading={patientsQuery.isLoading}
				patientsFetching={patientsQuery.isFetching}
				patientOptions={patientOptions}
				serviceTypes={typesQuery.data ?? []}
				form={form}
				pending={createMutation.isPending}
				onOpenChange={(open) => {
					if (!open) closeComposer();
					else setComposerOpen(true);
				}}
				onClose={closeComposer}
				onPatientFilterChange={setPatientFilter}
				onPatientChange={onPatientChange}
				onServiceTypeChange={applyServiceType}
				onSubmit={(values) => createMutation.mutate(values)}
			/>

			<OverlapConfirmDialog
				open={pendingOverlap}
				reason={overlapReason}
				pending={createMutation.isPending}
				conflicts={overlapConflicts}
				onReasonChange={setOverlapReason}
				onConfirm={() => {
					if (!overlapReason.trim()) {
						toast.error("Informe o motivo do override.");
						return;
					}
					submitCreate(true, overlapReason);
				}}
				onCancel={() => {
					setPendingOverlap(false);
					setOverlapReason("");
					setOverlapConflicts([]);
				}}
			/>

			<RescheduleMoveDialog
				pending={pendingMove}
				suppressed={moveOverlapOpen}
				saving={moveMutation.isPending && !moveOverlapOpen}
				onConfirm={() => confirmMove(false)}
				onCancel={() => {
					if (moveMutation.isPending) return;
					setPendingMove(null);
				}}
			/>

			<OverlapConfirmDialog
				open={moveOverlapOpen}
				reason={moveOverlapReason}
				pending={moveMutation.isPending}
				conflicts={moveOverlapConflicts}
				onReasonChange={setMoveOverlapReason}
				onConfirm={() => {
					if (!moveOverlapReason.trim()) {
						toast.error("Informe o motivo do override.");
						return;
					}
					confirmMove(true, moveOverlapReason);
				}}
				onCancel={() => {
					setMoveOverlapOpen(false);
					setMoveOverlapReason("");
					setMoveOverlapConflicts([]);
					setPendingMove(null);
				}}
			/>

			{rangeQuery.isError && (
				<ErrorState
					message={(rangeQuery.error as Error).message}
					onRetry={() => rangeQuery.refetch()}
				/>
			)}
			{rangeQuery.isLoading && (
				<Skeleton className="h-[min(72vh,820px)] w-full rounded-xl" />
			)}
			{boardReady && (
				<AgendaCalendar
					date={date}
					view={view}
					events={events}
					onNavigate={(next) => {
						setDate(next);
						setSelectedDay(toDateString(next));
					}}
					onView={setView}
					onOpenSession={(sessionId) =>
						router.push(
							buildSessionHref(sessionId, buildAgendaHref(date, view))
						)
					}
					onSelectSlot={({ date: slotDate, time, durationMinutes }) => {
						const allDayLike = durationMinutes >= 12 * 60;
						openComposer(
							slotDate,
							allDayLike ? "09:00" : time,
							allDayLike ? undefined : durationMinutes
						);
					}}
					onRequestReschedule={(target) => {
						setPendingMove(target);
						setMoveOverlapOpen(false);
						setMoveOverlapReason("");
						setMoveOverlapConflicts([]);
					}}
				/>
			)}
		</div>
	);
};

export default AgendaClient;
