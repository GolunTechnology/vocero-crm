import { withAuth } from "@/lib/api";
import { agendaDisabledResponse, agendaEnabled } from "@/server/agenda/flag";
import { listGoogleCalendars } from "@/server/agenda/connectors/google";
import { getGoogleCredentials } from "@/server/agenda/connectors/google-credentials";
import { resolveCredentialScope } from "@/server/auth/doctor";

export const dynamic = "force-dynamic";

/** Lista los calendarios de escritura disponibles en la cuenta de Google conectada. */
export const GET = withAuth(async (session, req: Request) => {
  if (!agendaEnabled()) return agendaDisabledResponse();
  const requestedAgendaId = new URL(req.url).searchParams.get("agendaId");
  const scope = await resolveCredentialScope(session, requestedAgendaId);
  if (!scope.ok) return scope.response;

  const creds = await getGoogleCredentials(session.organizationId, {
    agendaId: scope.agendaId,
  });
  if (!creds) {
    return Response.json({
      connected: false,
      calendars: [],
      scopeLimited: false,
    });
  }

  try {
    const res = await listGoogleCalendars(creds);
    return Response.json({
      connected: true,
      status: creds.status,
      defaultCalendarId: creds.calendarId,
      calendars: res.calendars,
      scopeLimited: res.scopeLimited,
    });
  } catch (err) {
    return Response.json({
      connected: true,
      status: creds.status,
      defaultCalendarId: creds.calendarId,
      calendars: [],
      scopeLimited: false,
      error:
        err instanceof Error
          ? err.message
          : "No se pudieron listar los calendarios de Google",
    });
  }
});
