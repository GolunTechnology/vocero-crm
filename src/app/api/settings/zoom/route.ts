import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { agendaDisabledResponse, agendaEnabled } from "@/server/agenda/flag";
import { zoomConnector } from "@/server/agenda/connectors/zoom";
import {
  deleteZoomCredentials,
  getZoomCredentials,
  saveZoomCredentials,
  secretLast4,
} from "@/server/agenda/connectors/zoom-credentials";
import { resolveCredentialScope } from "@/server/auth/doctor";

export const dynamic = "force-dynamic";

/**
 * 015 — Conexión de Zoom. El secreto entra, pero nunca vuelve a salir: hacia
 * el navegador solo van sus últimos 4 y el estado.
 */

export const GET = withAuth(async (session, req: Request) => {
  if (!agendaEnabled()) return agendaDisabledResponse();
  const requestedAgendaId = new URL(req.url).searchParams.get("agendaId");
  const scope = await resolveCredentialScope(session, requestedAgendaId);
  if (!scope.ok) return scope.response;

  const creds = await getZoomCredentials(session.organizationId, {
    agendaId: scope.agendaId,
    exact: true,
  });
  if (!creds) {
    if (!scope.agendaId) return Response.json({ connection: null });
    const clinicCreds = await getZoomCredentials(session.organizationId, {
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
      fields: { accountId: creds.accountId, clientId: creds.clientId },
    },
    ...(scope.agendaId ? { inherited: false } : {}),
  });
});

const credsSchema = z.object({
  agendaId: z.string().trim().min(1).nullable().optional(),
  accountId: z.string().trim().min(1),
  clientId: z.string().trim().min(1),
  clientSecret: z.string().trim().min(1),
});

/** Guarda validando ANTES contra Zoom: unas credenciales que no sirven no llegan a la base. */
export const PUT = withAuth(async (session, req: Request) => {
  if (!agendaEnabled()) return agendaDisabledResponse();
  const body = await parseBody(req, credsSchema);
  if (!body.ok) return body.response;

  const scope = await resolveCredentialScope(session, body.data.agendaId);
  if (!scope.ok) return scope.response;

  const check = await zoomConnector.testConnection({
    accountId: body.data.accountId,
    clientId: body.data.clientId,
    clientSecret: body.data.clientSecret,
    status: "connected",
  });
  if (!check.ok) return apiError(422, "zoom_invalid", check.error);

  await saveZoomCredentials({
    organizationId: session.organizationId,
    agendaId: scope.agendaId,
    accountId: body.data.accountId,
    clientId: body.data.clientId,
    clientSecret: body.data.clientSecret,
  });

  return Response.json({
    connection: {
      status: "connected",
      secretLast4: secretLast4(body.data.clientSecret),
      fields: { accountId: body.data.accountId, clientId: body.data.clientId },
    },
    ...(scope.agendaId ? { inherited: false } : {}),
  });
});

export const DELETE = withAuth(async (session, req: Request) => {
  if (!agendaEnabled()) return agendaDisabledResponse();
  const requestedAgendaId = new URL(req.url).searchParams.get("agendaId");
  const scope = await resolveCredentialScope(session, requestedAgendaId);
  if (!scope.ok) return scope.response;

  await deleteZoomCredentials(session.organizationId, scope.agendaId);
  return Response.json({ ok: true });
});
