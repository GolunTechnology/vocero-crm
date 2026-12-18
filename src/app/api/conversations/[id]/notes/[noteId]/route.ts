import { apiError, withAuth } from "@/lib/api";
import { canConfigure } from "@/lib/auth/roles";
import { forbidDoctor } from "@/server/auth/doctor";
import { borrarNota, NotaError } from "@/server/notas";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string; noteId: string }> };

/** 050 — Borrar una nota: quien la escribió o quien administra. */
export const DELETE = withAuth(async (session, _req: Request, ctx: Params) => {
  const denied = forbidDoctor(
    session,
    "Los doctores tienen acceso solo de lectura a los chats"
  );
  if (denied) return denied;
  const { id, noteId } = await ctx.params;
  try {
    await borrarNota({ ...session, configura: canConfigure(session.role) }, id, noteId);
    return new Response(null, { status: 204 });
  } catch (err) {
    if (err instanceof NotaError) return apiError(err.status, err.code, err.message);
    throw err;
  }
});
