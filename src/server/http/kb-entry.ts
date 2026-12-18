import { conSesion } from "@/server/http/compartido";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { apiError, parseBody } from "@/lib/api";
import { isDoctor } from "@/lib/auth/roles";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { getAgendaById } from "@/server/agenda/agendas";
import { resolveDoctorAgenda } from "@/server/auth/doctor";


type Params = { params: Promise<{ id: string }> };

const patchSchema = z.object({
  question: z.string().trim().min(1).max(500).optional(),
  answer: z.string().trim().min(1).max(4000).optional(),
  content: z.string().trim().min(1).max(8000).optional(),
  agendaId: z.string().trim().min(1).nullable().optional(),
});

export const PATCH = conSesion(async (session, req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  const body = await parseBody(req, patchSchema);
  if (!body.ok) return body.response;

  const db = getDb();
  const existingRows = await db
    .select()
    .from(schema.kbEntry)
    .where(
      scoped(
        schema.kbEntry.organizationId,
        session.organizationId,
        eq(schema.kbEntry.id, id)
      )
    )
    .limit(1);
  const existing = existingRows[0];
  if (!existing) return apiError(404, "not_found", "Entrada no encontrada");

  const doctor = isDoctor(session.role);
  if (doctor) {
    const own = await resolveDoctorAgenda(session.organizationId, session.userId);
    if (!own || existing.agendaId !== own.id) {
      return apiError(403, "forbidden", "Solo puedes editar tu propio conocimiento");
    }
  } else if (body.data.agendaId) {
    const target = await getAgendaById(session.organizationId, body.data.agendaId);
    if (!target) {
      return apiError(404, "agenda_not_found", "Calendario no encontrado");
    }
  }

  const { agendaId: nextAgendaId, ...textFields } = body.data;
  const updates =
    !doctor && nextAgendaId !== undefined
      ? { ...textFields, agendaId: nextAgendaId, updatedAt: new Date() }
      : { ...textFields, updatedAt: new Date() };

  const updated = await db
    .update(schema.kbEntry)
    .set(updates)
    .where(
      scoped(
        schema.kbEntry.organizationId,
        session.organizationId,
        eq(schema.kbEntry.id, id)
      )
    )
    .returning();
  if (!updated[0]) return apiError(404, "not_found", "Entrada no encontrada");
  return Response.json({ entry: updated[0] });
});

export const DELETE = conSesion(async (session, _req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  const db = getDb();
  const existingRows = await db
    .select()
    .from(schema.kbEntry)
    .where(
      scoped(
        schema.kbEntry.organizationId,
        session.organizationId,
        eq(schema.kbEntry.id, id)
      )
    )
    .limit(1);
  const existing = existingRows[0];
  if (!existing) return apiError(404, "not_found", "Entrada no encontrada");

  if (isDoctor(session.role)) {
    const own = await resolveDoctorAgenda(session.organizationId, session.userId);
    if (!own || existing.agendaId !== own.id) {
      return apiError(
        403,
        "forbidden",
        "Solo puedes eliminar entradas de tu propio conocimiento"
      );
    }
  }

  const deleted = await db
    .delete(schema.kbEntry)
    .where(
      scoped(
        schema.kbEntry.organizationId,
        session.organizationId,
        eq(schema.kbEntry.id, id)
      )
    )
    .returning();
  if (!deleted[0]) return apiError(404, "not_found", "Entrada no encontrada");
  return Response.json({ deleted: true });
});
