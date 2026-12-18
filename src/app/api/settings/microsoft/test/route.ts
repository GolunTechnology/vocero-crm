import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { agendaDisabledResponse, agendaEnabled } from "@/server/agenda/flag";
import { microsoftConnector } from "@/server/agenda/connectors/microsoft";
import { getMicrosoftCredentials } from "@/server/agenda/connectors/microsoft-credentials";
import { resolveCredentialScope } from "@/server/auth/doctor";

export const dynamic = "force-dynamic";

const schema = z.object({
  agendaId: z.string().trim().min(1).nullable().optional(),
  tenantId: z.string().trim().optional(),
  clientId: z.string().trim().optional(),
  clientSecret: z.string().trim().optional(),
  refreshToken: z.string().trim().optional(),
  calendarId: z.string().trim().optional(),
});

/** Probar sin guardar; con los campos vacíos prueba lo ya guardado. */
export const POST = withAuth(async (session, req: Request) => {
  if (!agendaEnabled()) return agendaDisabledResponse();
  const body = await parseBody(req, schema);
  if (!body.ok) return body.response;

  const scope = await resolveCredentialScope(session, body.data.agendaId);
  if (!scope.ok) return scope.response;

  const stored = await getMicrosoftCredentials(session.organizationId, {
    agendaId: scope.agendaId,
  });
  const tenantId = body.data.tenantId || stored?.tenantId || "common";
  const clientId = body.data.clientId || stored?.clientId;
  const clientSecret = body.data.clientSecret || stored?.clientSecret;
  const refreshToken = body.data.refreshToken || stored?.refreshToken;
  const calendarId = body.data.calendarId || stored?.calendarId || "primary";

  if (!clientId || !clientSecret || !refreshToken) {
    return apiError(422, "invalid_body", "Faltan credenciales que probar");
  }

  const check = await microsoftConnector.testConnection({
    tenantId,
    clientId,
    clientSecret,
    refreshToken,
    calendarId,
    status: "connected",
  });
  if (!check.ok) return apiError(422, "microsoft_invalid", check.error);
  return Response.json({ ok: true, detail: check.detail ?? null });
});
