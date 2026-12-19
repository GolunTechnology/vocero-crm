import { z } from "zod";
import { apiError, parseBody } from "@/lib/api";
import { CONNECTOR_ORDER } from "@/lib/agenda-connectors";
import { isDoctor } from "@/lib/auth/roles";
import { forbidDoctor } from "@/server/auth/doctor";
import { agendaDisabledResponse, agendaEnabled } from "@/server/agenda/flag";
import {
  AgendaError,
  createAgenda,
  deleteAgenda,
  getAgendaById,
  getAgendaByUserId,
  listAgendas,
  updateAgenda,
} from "@/server/agenda/agendas";
import { conSesion } from "@/server/http/compartido";

const intervalSchema = z.object({
  start: z.string(),
  end: z.string(),
});

const agendaFieldsSchema = z.object({
  name: z.string().optional(),
  description: z.string().nullish(),
  color: z.string().optional(),
  weeklyHours: z.record(z.string(), z.array(intervalSchema)).optional(),
  slotMinutes: z.number().optional(),
  bufferMinutes: z.number().optional(),
  minNoticeHours: z.number().optional(),
  maxDaysAhead: z.number().optional(),
  timezone: z.string().optional(),
  connector: z
    .string()
    .refine((v) => (CONNECTOR_ORDER as readonly string[]).includes(v), {
      message: "Conector desconocido",
    })
    .optional(),
  meetingLink: z.string().nullish(),
  includeVideoLink: z.boolean().optional(),
  googleCalendarId: z.string().nullish(),
  userId: z.string().nullish(),
  active: z.boolean().optional(),
});

const postSchema = agendaFieldsSchema.extend({
  name: z.string().trim().min(1, "El nombre del calendario es obligatorio"),
});

type IdParams = { params: Promise<{ id: string }> };

function mapAgendaError(err: unknown): Response {
  if (err instanceof AgendaError) {
    if (err.code === "not_found") {
      return apiError(404, "not_found", err.message);
    }
    return apiError(422, "invalid_body", err.message);
  }
  throw err;
}

export const GET = conSesion(async (session) => {
  if (!agendaEnabled()) return agendaDisabledResponse();
  if (isDoctor(session.role)) {
    const own = await getAgendaByUserId(session.organizationId, session.userId);
    return Response.json({ agendas: own ? [own] : [] });
  }
  const agendas = await listAgendas(session.organizationId);
  return Response.json({ agendas });
});

export const POST = conSesion(async (session, req: Request) => {
  if (!agendaEnabled()) return agendaDisabledResponse();
  const denied = forbidDoctor(session);
  if (denied) return denied;
  const body = await parseBody(req, postSchema);
  if (!body.ok) return body.response;

  try {
    const agenda = await createAgenda(session.organizationId, body.data);
    return Response.json({ agenda }, { status: 201 });
  } catch (err) {
    return mapAgendaError(err);
  }
});

export const GET_ONE = conSesion(async (session, _req: Request, ctx: IdParams) => {
  if (!agendaEnabled()) return agendaDisabledResponse();
  const { id } = await ctx.params;
  const agenda = await getAgendaById(session.organizationId, id);
  if (!agenda) return apiError(404, "not_found", "Calendario no encontrado");
  if (isDoctor(session.role) && agenda.userId !== session.userId) {
    return apiError(403, "forbidden", "Solo puedes consultar tu propio calendario");
  }
  return Response.json({ agenda });
});

export const PATCH = conSesion(async (session, req: Request, ctx: IdParams) => {
  if (!agendaEnabled()) return agendaDisabledResponse();
  const { id } = await ctx.params;
  const body = await parseBody(req, agendaFieldsSchema);
  if (!body.ok) return body.response;

  if (isDoctor(session.role)) {
    const existing = await getAgendaById(session.organizationId, id);
    if (!existing) return apiError(404, "not_found", "Calendario no encontrado");
    if (existing.userId !== session.userId) {
      return apiError(403, "forbidden", "Solo puedes editar tu propio calendario");
    }
  }

  const input = isDoctor(session.role)
    ? { ...body.data, active: undefined, userId: undefined }
    : body.data;

  try {
    const agenda = await updateAgenda(session.organizationId, id, input);
    return Response.json({ agenda });
  } catch (err) {
    return mapAgendaError(err);
  }
});

export const DELETE = conSesion(async (session, _req: Request, ctx: IdParams) => {
  if (!agendaEnabled()) return agendaDisabledResponse();
  const denied = forbidDoctor(session);
  if (denied) return denied;
  const { id } = await ctx.params;

  try {
    await deleteAgenda(session.organizationId, id);
    return Response.json({ ok: true });
  } catch (err) {
    return mapAgendaError(err);
  }
});
