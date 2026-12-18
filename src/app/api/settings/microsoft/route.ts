import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { agendaDisabledResponse, agendaEnabled } from "@/server/agenda/flag";
import { microsoftConnector } from "@/server/agenda/connectors/microsoft";
import {
  deleteMicrosoftCredentials,
  getMicrosoftCredentials,
  saveMicrosoftCredentials,
  secretLast4,
} from "@/server/agenda/connectors/microsoft-credentials";
import { resolveCredentialScope } from "@/server/auth/doctor";

export const dynamic = "force-dynamic";

/** Conexión de Microsoft 365 / Outlook. Los secretos nunca vuelven al navegador. */

export const GET = withAuth(async (session, req: Request) => {
  if (!agendaEnabled()) return agendaDisabledResponse();
  const requestedAgendaId = new URL(req.url).searchParams.get("agendaId");
  const scope = await resolveCredentialScope(session, requestedAgendaId);
  if (!scope.ok) return scope.response;

  const creds = await getMicrosoftCredentials(session.organizationId, {
    agendaId: scope.agendaId,
    exact: true,
  });
  if (!creds) {
    if (!scope.agendaId) return Response.json({ connection: null });
    const clinicCreds = await getMicrosoftCredentials(session.organizationId, {
      agendaId: null,
      exact: true,
    });
    return Response.json({
      connection: null,
      inherited: Boolean(clinicCreds),
    });
  }
  return Response.json({
    connection: {
      status: creds.status,
      secretLast4: secretLast4(creds.clientSecret),
      fields: {
        tenantId: creds.tenantId,
        clientId: creds.clientId,
        calendarId: creds.calendarId,
      },
    },
    ...(scope.agendaId ? { inherited: false } : {}),
  });
});

const credsSchema = z.object({
  agendaId: z.string().trim().min(1).nullable().optional(),
  tenantId: z.string().trim().optional(),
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

  const tenantId = body.data.tenantId?.trim() || "common";
  const calendarId = body.data.calendarId?.trim() || "primary";
  const check = await microsoftConnector.testConnection({
    tenantId,
    clientId: body.data.clientId,
    clientSecret: body.data.clientSecret,
    refreshToken: body.data.refreshToken,
    calendarId,
    status: "connected",
  });
  if (!check.ok) return apiError(422, "microsoft_invalid", check.error);

  await saveMicrosoftCredentials({
    organizationId: session.organizationId,
    agendaId: scope.agendaId,
    tenantId,
    clientId: body.data.clientId,
    clientSecret: body.data.clientSecret,
    refreshToken: body.data.refreshToken,
    calendarId,
  });

  return Response.json({
    connection: {
      status: "connected",
      secretLast4: secretLast4(body.data.clientSecret),
      fields: { tenantId, clientId: body.data.clientId, calendarId },
    },
    ...(scope.agendaId ? { inherited: false } : {}),
  });
});

export const DELETE = withAuth(async (session, req: Request) => {
  if (!agendaEnabled()) return agendaDisabledResponse();
  const requestedAgendaId = new URL(req.url).searchParams.get("agendaId");
  const scope = await resolveCredentialScope(session, requestedAgendaId);
  if (!scope.ok) return scope.response;

  await deleteMicrosoftCredentials(session.organizationId, scope.agendaId);
  return Response.json({ ok: true });
});
