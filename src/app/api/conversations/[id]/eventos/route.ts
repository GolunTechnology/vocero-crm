import { apiError, withAuth } from "@/lib/api";
import { isDoctor } from "@/lib/auth/roles";
import { canDoctorReadConversation } from "@/server/auth/doctor";
import { eventosDeConversacion } from "@/server/inbox/eventos";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** 054 — Los eventos del hilo (etapas y traspaso), por hora. Ajena: 404. */
export const GET = withAuth(async (session, _req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  if (
    isDoctor(session.role) &&
    !(await canDoctorReadConversation(session.organizationId, session.userId, id))
  ) {
    return apiError(
      403,
      "forbidden",
      "Solo puedes ver chats de pacientes con cita en tu agenda"
    );
  }
  const eventos = await eventosDeConversacion(session.organizationId, id);
  if (!eventos) return apiError(404, "not_found", "Conversación no encontrada");
  return Response.json({ eventos });
});
