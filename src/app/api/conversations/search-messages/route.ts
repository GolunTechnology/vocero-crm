import { apiError, withAuth } from "@/lib/api";
import { isDoctor } from "@/lib/auth/roles";
import { BUSQUEDA_MAX_CARACTERES, BUSQUEDA_MIN_CARACTERES } from "@/lib/busqueda-mensajes";
import { getDoctorBookedConversationIds } from "@/server/auth/doctor";
import { buscarMensajes } from "@/server/inbox/buscar-mensajes";

export const dynamic = "force-dynamic";

/**
 * 079 — Buscar dentro de los mensajes de la Bandeja: `?q=` (mín. 3 caracteres).
 * Mismos permisos que la lista: la organización de la sesión, nada más.
 */
export const GET = withAuth(async (session, req: Request) => {
  const q = (new URL(req.url).searchParams.get("q") ?? "").trim();
  if (q.length < BUSQUEDA_MIN_CARACTERES) {
    return apiError(400, "consulta_corta", `Escribe al menos ${BUSQUEDA_MIN_CARACTERES} caracteres`);
  }
  if (q.length > BUSQUEDA_MAX_CARACTERES) {
    return apiError(400, "consulta_larga", "La búsqueda es demasiado larga");
  }
  if (isDoctor(session.role)) {
    const allowed = await getDoctorBookedConversationIds(session.organizationId, session.userId);
    if (allowed.size === 0) return Response.json({ resultados: [] });
    const resultados = await buscarMensajes(session.organizationId, q);
    return Response.json({
      resultados: resultados.filter((r) => allowed.has(r.conversationId)),
    });
  }
  return Response.json({ resultados: await buscarMensajes(session.organizationId, q) });
});
