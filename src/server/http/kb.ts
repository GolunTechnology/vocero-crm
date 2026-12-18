import { conSesion } from "@/server/http/compartido";
import { asc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { apiError, parseBody } from "@/lib/api";
import { isDoctor } from "@/lib/auth/roles";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { getAgendaById } from "@/server/agenda/agendas";
import { resolveDoctorAgenda } from "@/server/auth/doctor";


export const GET = conSesion(async (session, req?: Request) => {
  const db = getDb();

  if (isDoctor(session.role)) {
    const own = await resolveDoctorAgenda(session.organizationId, session.userId);
    if (!own) return Response.json({ entries: [] });
    const entries = await db
      .select()
      .from(schema.kbEntry)
      .where(
        scoped(
          schema.kbEntry.organizationId,
          session.organizationId,
          eq(schema.kbEntry.agendaId, own.id)
        )
      )
      .orderBy(asc(schema.kbEntry.createdAt));
    return Response.json({ entries });
  }

  const agendaParam = req ? new URL(req.url).searchParams.get("agendaId") : null;
  const extraFilter =
    agendaParam === "general"
      ? isNull(schema.kbEntry.agendaId)
      : agendaParam
        ? eq(schema.kbEntry.agendaId, agendaParam)
        : undefined;

  const entries = await db
    .select()
    .from(schema.kbEntry)
    .where(scoped(schema.kbEntry.organizationId, session.organizationId, extraFilter))
    .orderBy(asc(schema.kbEntry.createdAt));
  return Response.json({ entries });
});

const createSchema = z
  .discriminatedUnion("kind", [
    z.object({
      kind: z.literal("qa"),
      question: z.string().trim().min(1).max(500),
      answer: z.string().trim().min(1).max(4000),
      agendaId: z.string().trim().min(1).nullable().optional(),
    }),
    z.object({
      kind: z.literal("block"),
      content: z.string().trim().min(1).max(8000),
      agendaId: z.string().trim().min(1).nullable().optional(),
    }),
  ]);

export const POST = conSesion(async (session, req: Request) => {
  const body = await parseBody(req, createSchema);
  if (!body.ok) return body.response;

  let targetAgendaId: string | null = null;
  if (isDoctor(session.role)) {
    const own = await resolveDoctorAgenda(session.organizationId, session.userId);
    if (!own) {
      return apiError(
        403,
        "no_agenda",
        "Tu usuario aún no tiene un calendario asignado"
      );
    }
    targetAgendaId = own.id;
  } else if (body.data.agendaId) {
    const target = await getAgendaById(session.organizationId, body.data.agendaId);
    if (!target) {
      return apiError(404, "agenda_not_found", "Calendario no encontrado");
    }
    targetAgendaId = target.id;
  }

  const db = getDb();
  const inserted = await db
    .insert(schema.kbEntry)
    .values({
      id: newId("kbEntry"),
      organizationId: session.organizationId,
      agendaId: targetAgendaId,
      kind: body.data.kind,
      question: body.data.kind === "qa" ? body.data.question : null,
      answer: body.data.kind === "qa" ? body.data.answer : null,
      content: body.data.kind === "block" ? body.data.content : null,
    })
    .returning();
  if (!inserted[0]) return apiError(500, "internal", "No se pudo crear");
  return Response.json({ entry: inserted[0] }, { status: 201 });
});
