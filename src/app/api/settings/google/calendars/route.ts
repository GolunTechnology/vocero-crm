import { withAuth } from "@/lib/api";
import { agendaDisabledResponse, agendaEnabled } from "@/server/agenda/flag";
import { listGoogleCalendars } from "@/server/agenda/connectors/google";
import { getGoogleCredentials } from "@/server/agenda/connectors/google-credentials";

export const dynamic = "force-dynamic";

/** Lista los calendarios de escritura disponibles en la cuenta de Google conectada. */
export const GET = withAuth(async (session) => {
  if (!agendaEnabled()) return agendaDisabledResponse();

  const creds = await getGoogleCredentials(session.organizationId);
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
