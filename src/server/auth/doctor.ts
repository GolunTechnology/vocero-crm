import { eq, inArray } from "drizzle-orm";
import { redirect } from "next/navigation";
import { apiError } from "@/lib/api";
import { isDoctor } from "@/lib/auth/roles";
import { getSessionOrNull, type SessionContext } from "@/lib/auth/session";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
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

/**
 * IDs de conversaciones de pacientes que tienen alguna cita (sesión) en la
 * agenda del doctor dentro de la organización.
 */
export async function getDoctorBookedConversationIds(
  organizationId: string,
  userId: string
): Promise<Set<string>> {
  const own = await resolveDoctorAgenda(organizationId, userId);
  if (!own) return new Set();

  const db = getDb();
  const bookings = await db
    .select({
      conversationId: schema.booking.conversationId,
      contactId: schema.booking.contactId,
    })
    .from(schema.booking)
    .where(
      scoped(
        schema.booking.organizationId,
        organizationId,
        eq(schema.booking.agendaId, own.id),
        eq(schema.booking.kind, "session")
      )
    );

  const allowed = new Set<string>();
  const contactIds = new Set<string>();
  for (const row of bookings) {
    if (row.conversationId) allowed.add(row.conversationId);
    if (row.contactId) contactIds.add(row.contactId);
  }

  if (contactIds.size > 0) {
    const convs = await db
      .select({ id: schema.conversation.id })
      .from(schema.conversation)
      .where(
        scoped(
          schema.conversation.organizationId,
          organizationId,
          inArray(schema.conversation.contactId, [...contactIds])
        )
      );
    for (const c of convs) {
      allowed.add(c.id);
    }
  }

  return allowed;
}

/** Verifica si el doctor puede leer una conversación puntual (solo lectura). */
export async function canDoctorReadConversation(
  organizationId: string,
  userId: string,
  conversationId: string
): Promise<boolean> {
  const allowed = await getDoctorBookedConversationIds(organizationId, userId);
  return allowed.has(conversationId);
}
