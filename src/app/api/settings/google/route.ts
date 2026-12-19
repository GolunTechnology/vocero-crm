import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { agendaDisabledResponse, agendaEnabled } from "@/server/agenda/flag";
import { googleConnector } from "@/server/agenda/connectors/google";
import { googleOAuthConfig } from "@/server/agenda/connectors/google-oauth";
import {
  deleteGoogleCredentials,
  getGoogleCredentials,
  saveGoogleCredentials,
  secretLast4,
} from "@/server/agenda/connectors/google-credentials";
import { resolveCredentialScope } from "@/server/auth/doctor";

export const dynamic = "force-dynamic";

/** 015 — Conexión de Google Calendar. Los secretos entran y no vuelven a salir. */

export const GET = withAuth(async (session, req: Request) => {
  if (!agendaEnabled()) return agendaDisabledResponse();
  const requestedAgendaId = new URL(req.url).searchParams.get("agendaId");
  const scope = await resolveCredentialScope(session, requestedAgendaId);
  if (!scope.ok) return scope.response;

  const oauthAvailable = googleOAuthConfig().configured;
  const creds = await getGoogleCredentials(session.organizationId, {
    agendaId: scope.agendaId,
    exact: true,
  });
  if (!creds) {
    if (!scope.agendaId) return Response.json({ connection: null, oauthAvailable });
    const clinicCreds = await getGoogleCredentials(session.organizationId, {
      agendaId: null,
      exact: true,
    });
    return Response.json({
      connection: null,
      inherited: Boolean(clinicCreds),
      oauthAvailable,
    });
  }
  return Response.json({
    connection: {
      status: creds.status,
      secretLast4: secretLast4(creds.clientSecret),
      fields: { clientId: creds.clientId, calendarId: creds.calendarId },
    },
    ...(scope.agendaId ? { inherited: false } : {}),
    oauthAvailable,
  });
});

const credsSchema = z.object({
  agendaId: z.string().trim().min(1).nullable().optional(),
  clientId: z.string().trim().min(1),
  clientSecret: z.string().trim().min(1),
  refreshToken: z.string().trim().min(1),
  calendarId: z.string().trim().optional(),
});

export const PUT = withAuth(async (session, req: Request) => {
  if (!agendaEnabled()) return agendaDisabledResponse();
  const body = await parseBody(req, credsSchema);
  if (!body.ok) return body.response;

  const scope = await resolveCredentialScope(session, body.data.agendaId);
  if (!scope.ok) return scope.response;

  const calendarId = body.data.calendarId?.trim() || "primary";
  const check = await googleConnector.testConnection({
    clientId: body.data.clientId,
    clientSecret: body.data.clientSecret,
    refreshToken: body.data.refreshToken,
    calendarId,
    status: "connected",
  });
  if (!check.ok) return apiError(422, "google_invalid", check.error);

  await saveGoogleCredentials({
    organizationId: session.organizationId,
    agendaId: scope.agendaId,
    clientId: body.data.clientId,
    clientSecret: body.data.clientSecret,
    refreshToken: body.data.refreshToken,
    calendarId,
  });

  return Response.json({
    connection: {
      status: "connected",
      secretLast4: secretLast4(body.data.clientSecret),
      fields: { clientId: body.data.clientId, calendarId },
    },
    ...(scope.agendaId ? { inherited: false } : {}),
  });
});

export const DELETE = withAuth(async (session, req: Request) => {
  if (!agendaEnabled()) return agendaDisabledResponse();
  const requestedAgendaId = new URL(req.url).searchParams.get("agendaId");
  const scope = await resolveCredentialScope(session, requestedAgendaId);
  if (!scope.ok) return scope.response;

  await deleteGoogleCredentials(session.organizationId, scope.agendaId);
  return Response.json({ ok: true });
});
