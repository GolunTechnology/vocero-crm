import { conSesion } from "@/server/http/compartido";
import { z } from "zod";
import { apiError, parseBody } from "@/lib/api";
import { isDoctor } from "@/lib/auth/roles";
import { parseRangeQuery } from "@/lib/time/calendar";
import { resolveDoctorAgenda } from "@/server/auth/doctor";
import { agendaDisabledResponse, agendaEnabled } from "@/server/agenda/flag";
import { agendaToSettings, getAgendaById } from "@/server/agenda/agendas";
import { listBookings, listBookingsInRange } from "@/server/agenda/queries";
import { getSettings } from "@/server/agenda/settings";
import { createBlock, createSessionBooking } from "@/server/agenda/service";
import { bookingErrorResponse, bookingPayload } from "@/server/agenda/http";


/**
 * 215 — Con `?from=AAAA-MM-DD&to=AAAA-MM-DD` (días del negocio, inclusivos,
 * máximo 92), TODAS las citas de ese rango para el calendario, en orden, más
 * lo que la pantalla necesita para pintarlas: `timezone`, `weeklyHours`,
 * `range` y `truncated` (tope de seguridad de 3 000).
 *
 * Sin parámetros responde EXACTAMENTE lo de siempre (`{ bookings }`, las
 * últimas 200): es lo que leen los guiones E2E de 015. Un rango que no cuadra
 * (uno solo de los dos, fecha inexistente, al revés o demasiado largo) es 422
 * `invalid_range`.
 */
export const GET = conSesion(async (session, req: Request) => {
  if (!agendaEnabled()) return agendaDisabledResponse();
  const url = new URL(req.url);
  const query = parseRangeQuery(url.searchParams.get("from"), url.searchParams.get("to"));
  if (!query.ok) return apiError(422, "invalid_range", query.message);

  if (isDoctor(session.role)) {
    const own = await resolveDoctorAgenda(session.organizationId, session.userId);
    if (!own) {
      if (!query.range) return Response.json({ bookings: [] });
      const settings = await getSettings(session.organizationId);
      return Response.json({
        bookings: [],
        timezone: settings.timezone,
        weeklyHours: settings.weeklyHours,
        range: query.range,
        truncated: false,
      });
    }
    if (!query.range) {
      const bookings = await listBookings(session.organizationId, undefined, {
        agendaId: own.id,
      });
      return Response.json({ bookings });
    }
    const settings = agendaToSettings(own);
    const { bookings, truncated } = await listBookingsInRange(
      session.organizationId,
      query.range,
      settings,
      { agendaId: own.id }
    );
    return Response.json({
      bookings,
      timezone: settings.timezone,
      weeklyHours: settings.weeklyHours,
      range: query.range,
      truncated,
    });
  }

  const agendaId = url.searchParams.get("agendaId")?.trim() || undefined;
  if (!query.range) {
    const bookings = await listBookings(
      session.organizationId,
      undefined,
      agendaId ? { agendaId } : undefined
    );
    return Response.json({ bookings });
  }

  let settings;
  if (agendaId) {
    const agenda = await getAgendaById(session.organizationId, agendaId);
    if (!agenda) {
      return apiError(404, "not_found", "Calendario no encontrado");
    }
    settings = agendaToSettings(agenda);
  } else {
    settings = await getSettings(session.organizationId);
  }
  const { bookings, truncated } = await listBookingsInRange(
    session.organizationId,
    query.range,
    settings,
    agendaId ? { agendaId } : undefined
  );
  return Response.json({
    bookings,
    timezone: settings.timezone,
    weeklyHours: settings.weeklyHours,
    range: query.range,
    truncated,
  });
});

const postSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("session"),
    contactId: z.string().min(1),
    conversationId: z.string().min(1).nullish(),
    agendaId: z.string().min(1).nullish(),
    startUtc: z.string().min(1),
    notes: z.string().nullish(),
  }),
  z.object({
    kind: z.literal("block"),
    agendaId: z.string().min(1).nullish(),
    startUtc: z.string().min(1),
    durationMinutes: z.number().int().min(5).max(600),
    notes: z.string().nullish(),
  }),
]);

/**
 * 015 — El operador agenda o bloquea.
 *
 * Responde **201**, igual que la superficie del bot: el código de creación es
 * contrato, no un detalle.
 *
 * A diferencia del agente, el operador NO pasa por `offered_slot`: elige de la
 * disponibilidad que está viendo en pantalla. La re-validación y el candado
 * anti doble-booking sí aplican igual.
 */
export const POST = conSesion(async (session, req: Request) => {
  if (!agendaEnabled()) return agendaDisabledResponse();
  const body = await parseBody(req, postSchema);
  if (!body.ok) return body.response;

  let forcedAgendaId: string | undefined;
  if (isDoctor(session.role)) {
    const own = await resolveDoctorAgenda(session.organizationId, session.userId);
    if (!own) {
      return apiError(
        403,
        "forbidden",
        "Tu cuenta todavía no tiene un calendario asignado"
      );
    }
    forcedAgendaId = own.id;
  }

  try {
    if (body.data.kind === "block") {
      const block = await createBlock({
        organizationId: session.organizationId,
        agendaId: forcedAgendaId ?? body.data.agendaId ?? null,
        startUtc: body.data.startUtc,
        durationMinutes: body.data.durationMinutes,
        notes: body.data.notes ?? null,
      });
      return Response.json({ booking: { id: block.id } }, { status: 201 });
    }

    const result = await createSessionBooking({
      organizationId: session.organizationId,
      contactId: body.data.contactId,
      conversationId: body.data.conversationId ?? null,
      agendaId: forcedAgendaId ?? body.data.agendaId ?? null,
      startUtc: body.data.startUtc,
      notes: body.data.notes ?? null,
      source: "manual",
      requireOffer: false,
    });
    return Response.json(
      { booking: { id: result.booking.id }, ...bookingPayload(result) },
      { status: 201 }
    );
  } catch (err) {
    return bookingErrorResponse(err);
  }
});
