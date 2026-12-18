import { conSesion } from "@/server/http/compartido";
import { asc, eq } from "drizzle-orm";
import { isDoctor } from "@/lib/auth/roles";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { listAgendas } from "@/server/agenda/agendas";
import { renderKb } from "@/server/ai/prompts";
import { resolveDoctorAgenda } from "@/server/auth/doctor";


/**
 * Tamaño estimado del knowledge base (FR-020). v1 inyecta el KB completo al
 * prompt; umbral de aviso heurístico: ~24.000 caracteres (≈6k tokens).
 */
const WARN_CHARS = 24_000;

export const GET = conSesion(async (session) => {
  const db = getDb();

  if (isDoctor(session.role)) {
    const own = await resolveDoctorAgenda(session.organizationId, session.userId);
    if (!own) {
      return Response.json({ chars: 0, warnAt: WARN_CHARS, warning: false });
    }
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
    const chars = entries.length === 0 ? 0 : renderKb(entries).length;
    return Response.json({
      chars,
      warnAt: WARN_CHARS,
      warning: chars >= WARN_CHARS,
    });
  }

  const entries = await db
    .select()
    .from(schema.kbEntry)
    .where(scoped(schema.kbEntry.organizationId, session.organizationId))
    .orderBy(asc(schema.kbEntry.createdAt));
  const agendas = entries.some((e) => Boolean(e.agendaId))
    ? await listAgendas(session.organizationId)
    : undefined;
  const chars = entries.length === 0 ? 0 : renderKb(entries, agendas).length;
  return Response.json({
    chars,
    warnAt: WARN_CHARS,
    warning: chars >= WARN_CHARS,
  });
});
