import { addDaysISO, todayInTz } from "@/lib/time/slots";
import {
  agendaToSettings,
  getAgendaById,
  listAgendas,
} from "@/server/agenda/agendas";
import {
  buildCandidateSlots,
  computeAvailability,
  type AvailableSlot,
} from "@/server/agenda/availability";
import type { OfferedSlot } from "@/server/agenda/offers";
import { getSettings } from "@/server/agenda/settings";
import {
  armarHuecos,
  daysWithAgenda,
  type ConsultaDeHuecos,
} from "@/server/agenda/spread";

/**
 * Disponibilidad para el agente conversacional con soporte de N calendarios:
 * - Si viene `agendaId`, consulta solo ese especialista (404 si no existe o está pausado).
 * - Si no viene `agendaId` y la organización tiene agendas activas, consulta todas
 *   en paralelo, etiqueta cada hueco con su doctor y deduplica instantes repetidos.
 * - Si la organización no ha creado agendas activas, conserva exactamente el flujo clásico.
 */

export type BotAvailabilitySlot = {
  startUtc: string;
  endUtc: string;
  label: string;
  dayIso: string;
  dayLabel: string;
  time: string;
  agenda?: { id: string; name: string };
};

export type BotAvailabilityResult =
  | { notFound: true }
  | {
      slots: BotAvailabilitySlot[];
      diasConAgenda: string[];
      query: ConsultaDeHuecos;
      offers: OfferedSlot[];
    };

/**
 * PURA: combina huecos de varios especialistas ordenados cronológicamente y
 * deduplica por instante exacto (gana la agenda que aparece antes en el orden).
 */
export function mergeAgendaSlots(lists: AvailableSlot[][]): AvailableSlot[] {
  const combined = lists
    .flat()
    .sort((a, b) => Date.parse(a.startUtc) - Date.parse(b.startUtc));

  const seen = new Set<number>();
  const out: AvailableSlot[] = [];
  for (const slot of combined) {
    const epoch = Date.parse(slot.startUtc);
    if (seen.has(epoch)) continue;
    seen.add(epoch);
    out.push(slot);
  }
  return out;
}

function withAgendaTag(
  slots: AvailableSlot[],
  agenda: { id: string; name: string }
): AvailableSlot[] {
  return slots.map((s) => ({
    ...s,
    label: `${s.label} con ${agenda.name}`,
    agenda: { id: agenda.id, name: agenda.name },
  }));
}

export async function queryBotAvailability(input: {
  organizationId: string;
  now: Date;
  date: string | null;
  limit: number;
  perDay: number;
  days: number;
  agendaId: string | null;
}): Promise<BotAvailabilityResult> {
  const { organizationId, now, date, limit, perDay, days, agendaId } = input;

  if (agendaId) {
    const agenda = await getAgendaById(organizationId, agendaId);
    if (!agenda || !agenda.active) {
      return { notFound: true };
    }
    const settings = agendaToSettings(agenda);
    const hoy = todayInTz(now, settings.timezone);
    const dentro =
      !date || (date >= hoy && date <= addDaysISO(hoy, settings.maxDaysAhead));
    const raw = dentro
      ? await computeAvailability(organizationId, {
          settings,
          now,
          agendaId: agenda.id,
          googleCalendarId: agenda.googleCalendarId,
          ...(date ? { fromISO: date, toISO: date } : {}),
        })
      : [];
    const todos = withAgendaTag(raw, agenda);
    const { slots, query } = armarHuecos({
      todos,
      timezone: settings.timezone,
      now,
      maxDaysAhead: settings.maxDaysAhead,
      limit,
      perDay,
      days,
      date,
      candidatosDelDia:
        date && dentro ? buildCandidateSlots(settings, date, date).length : 0,
    });
    const outSlots: BotAvailabilitySlot[] = slots.map((s) => ({
      startUtc: s.startUtc,
      endUtc: s.endUtc,
      label: s.label,
      dayIso: s.dayIso,
      dayLabel: s.dayLabel,
      time: s.time,
      agenda: { id: agenda.id, name: agenda.name },
    }));
    return {
      slots: outSlots,
      diasConAgenda: daysWithAgenda(slots),
      query,
      offers: outSlots.map((s) => ({
        startUtc: s.startUtc,
        label: s.label,
        agendaId: agenda.id,
      })),
    };
  }

  const activeAgendas = await listAgendas(organizationId, { onlyActive: true });
  if (activeAgendas.length > 0) {
    const orgSettings = await getSettings(organizationId);
    const maxDaysAhead = Math.max(...activeAgendas.map((a) => a.maxDaysAhead));
    let candidatosDelDia = 0;

    const perAgendaLists = await Promise.all(
      activeAgendas.map(async (agenda) => {
        const settings = agendaToSettings(agenda);
        const hoy = todayInTz(now, settings.timezone);
        const dentro =
          !date ||
          (date >= hoy && date <= addDaysISO(hoy, settings.maxDaysAhead));
        if (date && dentro) {
          candidatosDelDia += buildCandidateSlots(settings, date, date).length;
        }
        if (!dentro) return [];
        const raw = await computeAvailability(organizationId, {
          settings,
          now,
          agendaId: agenda.id,
          googleCalendarId: agenda.googleCalendarId,
          ...(date ? { fromISO: date, toISO: date } : {}),
        });
        return withAgendaTag(raw, agenda);
      })
    );

    const todos = mergeAgendaSlots(perAgendaLists);
    const { slots, query } = armarHuecos({
      todos,
      timezone: orgSettings.timezone,
      now,
      maxDaysAhead,
      limit,
      perDay,
      days,
      date,
      candidatosDelDia,
    });
    const outSlots: BotAvailabilitySlot[] = slots.map((s) => ({
      startUtc: s.startUtc,
      endUtc: s.endUtc,
      label: s.label,
      dayIso: s.dayIso,
      dayLabel: s.dayLabel,
      time: s.time,
      ...(s.agenda ? { agenda: s.agenda } : {}),
    }));
    return {
      slots: outSlots,
      diasConAgenda: daysWithAgenda(slots),
      query,
      offers: outSlots.map((s) => ({
        startUtc: s.startUtc,
        label: s.label,
        agendaId: s.agenda?.id ?? null,
      })),
    };
  }

  const settings = await getSettings(organizationId);
  const hoy = todayInTz(now, settings.timezone);
  const dentro =
    !date || (date >= hoy && date <= addDaysISO(hoy, settings.maxDaysAhead));
  const todos = dentro
    ? await computeAvailability(organizationId, {
        settings,
        now,
        ...(date ? { fromISO: date, toISO: date } : {}),
      })
    : [];
  const { slots, query } = armarHuecos({
    todos,
    timezone: settings.timezone,
    now,
    maxDaysAhead: settings.maxDaysAhead,
    limit,
    perDay,
    days,
    date,
    candidatosDelDia:
      date && dentro ? buildCandidateSlots(settings, date, date).length : 0,
  });
  const outSlots: BotAvailabilitySlot[] = slots.map((s) => ({
    startUtc: s.startUtc,
    endUtc: s.endUtc,
    label: s.label,
    dayIso: s.dayIso,
    dayLabel: s.dayLabel,
    time: s.time,
  }));
  return {
    slots: outSlots,
    diasConAgenda: daysWithAgenda(slots),
    query,
    offers: outSlots.map((s) => ({ startUtc: s.startUtc, label: s.label })),
  };
}
