import { redirect } from "next/navigation";
import { apiError } from "@/lib/api";
import { isDoctor } from "@/lib/auth/roles";
import { getSessionOrNull, type SessionContext } from "@/lib/auth/session";
import { getAgendaByUserId, type Agenda } from "@/server/agenda/agendas";

/**
 * Bloquea el acceso del rol `doctor` a rutas administrativas/generales del
 * equipo (WhatsApp, IA, Pipeline, Equipo, Bandeja general, etc.).
 */
export function forbidDoctor(
  session: Pick<SessionContext, "role">,
  message = "Solo el equipo administrativo puede acceder a esta sección"
): Response | null {
  if (isDoctor(session.role)) {
    return apiError(403, "forbidden", message);
  }
  return null;
}

/** Redirige al doctor fuera de páginas exclusivas del equipo administrativo. */
export async function guardStaffPage(redirectTo = "/bookings"): Promise<void> {
  const session = await getSessionOrNull();
  if (isDoctor(session?.role)) {
    redirect(redirectTo);
  }
}

export async function resolveDoctorAgenda(
  organizationId: string,
  userId: string
): Promise<Agenda | null> {
  return getAgendaByUserId(organizationId, userId);
}
