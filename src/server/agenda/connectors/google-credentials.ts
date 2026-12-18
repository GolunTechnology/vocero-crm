import { and, eq, isNull } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { scoped } from "@/lib/db/tenant";

/**
 * 015 — Credenciales de la app de Google Cloud del propio negocio o de cada
 * especialista.
 *
 * DOS secretos cifrados: el client secret y el refresh token que el dueño pega
 * una sola vez. Mismo mecanismo AES-256-GCM que el resto.
 */

export type GoogleCreds = {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  calendarId: string;
  status: "connected" | "error";
  agendaId?: string | null;
};

function rowToCreds(
  row: typeof schema.googleCredentials.$inferSelect
): GoogleCreds {
  return {
    clientId: row.clientId,
    clientSecret: decryptSecret({
      cipher: row.clientSecretCipher,
      iv: row.clientSecretIv,
      tag: row.clientSecretTag,
    }),
    refreshToken: decryptSecret({
      cipher: row.refreshTokenCipher,
      iv: row.refreshTokenIv,
      tag: row.refreshTokenTag,
    }),
    calendarId: row.calendarId,
    status: row.status,
    agendaId: row.agendaId ?? null,
  };
}

export async function getGoogleCredentials(
  organizationId: string,
  opts?: { agendaId?: string | null; exact?: boolean }
): Promise<GoogleCreds | null> {
  const db = getDb();
  const agendaId = opts?.agendaId || null;

  if (agendaId) {
    const specific = await db
      .select()
      .from(schema.googleCredentials)
      .where(
        scoped(
          schema.googleCredentials.organizationId,
          organizationId,
          eq(schema.googleCredentials.agendaId, agendaId)
        )
      )
      .limit(1);
    if (specific[0]) return rowToCreds(specific[0]);
    if (opts?.exact) return null;
  }

  const rows = await db
    .select()
    .from(schema.googleCredentials)
    .where(
      scoped(
        schema.googleCredentials.organizationId,
        organizationId,
        isNull(schema.googleCredentials.agendaId)
      )
    )
    .limit(1);
  return rows[0] ? rowToCreds(rows[0]) : null;
}

export async function saveGoogleCredentials(input: {
  organizationId: string;
  agendaId?: string | null;
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  calendarId?: string | null;
}): Promise<void> {
  const db = getDb();
  const agendaId = input.agendaId || null;
  const secret = encryptSecret(input.clientSecret);
  const refresh = encryptSecret(input.refreshToken);
  const values = {
    clientId: input.clientId,
    clientSecretCipher: secret.cipher,
    clientSecretIv: secret.iv,
    clientSecretTag: secret.tag,
    refreshTokenCipher: refresh.cipher,
    refreshTokenIv: refresh.iv,
    refreshTokenTag: refresh.tag,
    calendarId: input.calendarId?.trim() || "primary",
    status: "connected" as const,
  };

  const existing = await db
    .select({ id: schema.googleCredentials.id })
    .from(schema.googleCredentials)
    .where(
      scoped(
        schema.googleCredentials.organizationId,
        input.organizationId,
        agendaId
          ? eq(schema.googleCredentials.agendaId, agendaId)
          : isNull(schema.googleCredentials.agendaId)
      )
    )
    .limit(1);

  if (existing[0]) {
    await db
      .update(schema.googleCredentials)
      .set({ ...values, updatedAt: new Date() })
      .where(
        and(
          eq(schema.googleCredentials.id, existing[0].id),
          eq(schema.googleCredentials.organizationId, input.organizationId)
        )
      );
  } else {
    await db.insert(schema.googleCredentials).values({
      id: newId("googleCredentials"),
      organizationId: input.organizationId,
      agendaId,
      ...values,
    });
  }
  clearGoogleTokenCache();
}

export async function deleteGoogleCredentials(
  organizationId: string,
  agendaId?: string | null
): Promise<void> {
  const db = getDb();
  await db
    .delete(schema.googleCredentials)
    .where(
      scoped(
        schema.googleCredentials.organizationId,
        organizationId,
        agendaId
          ? eq(schema.googleCredentials.agendaId, agendaId)
          : isNull(schema.googleCredentials.agendaId)
      )
    );
  clearGoogleTokenCache();
}

/** El estado `error` se escribe de verdad (ver zoom-credentials). */
export async function markGoogleError(
  organizationId: string,
  agendaId?: string | null
): Promise<void> {
  const db = getDb();
  await db
    .update(schema.googleCredentials)
    .set({ status: "error", updatedAt: new Date() })
    .where(
      scoped(
        schema.googleCredentials.organizationId,
        organizationId,
        agendaId
          ? eq(schema.googleCredentials.agendaId, agendaId)
          : isNull(schema.googleCredentials.agendaId)
      )
    );
}

export function secretLast4(secret: string): string {
  return secret.slice(-4);
}

/* Caché del access token, por proceso. Google los emite de una hora. */

type CachedToken = { token: string; expiresAtMs: number };

const globalForGoogle = globalThis as unknown as {
  __googleTokens?: Map<string, CachedToken>;
};

function tokenCache(): Map<string, CachedToken> {
  if (!globalForGoogle.__googleTokens) globalForGoogle.__googleTokens = new Map();
  return globalForGoogle.__googleTokens;
}

export function getCachedGoogleToken(key: string): string | null {
  const hit = tokenCache().get(key);
  if (!hit) return null;
  if (hit.expiresAtMs <= Date.now()) {
    tokenCache().delete(key);
    return null;
  }
  return hit.token;
}

export function setCachedGoogleToken(
  key: string,
  token: string,
  expiresInSeconds: number
): void {
  const ttl = Math.max(30, expiresInSeconds - 60) * 1000;
  tokenCache().set(key, { token, expiresAtMs: Date.now() + ttl });
}

export function clearGoogleTokenCache(): void {
  tokenCache().clear();
}
