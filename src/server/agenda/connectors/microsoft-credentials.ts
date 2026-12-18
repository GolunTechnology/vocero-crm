import { and, eq, isNull } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { scoped } from "@/lib/db/tenant";

/**
 * Credenciales de Microsoft 365 / Outlook (clínica o calendario individual
 * de un doctor). Mismo cifrado AES-256-GCM para `clientSecret` y `refreshToken`.
 */
export type MicrosoftCreds = {
  tenantId: string;
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  calendarId: string;
  status: "connected" | "error";
  agendaId?: string | null;
};

function rowToCreds(
  row: typeof schema.microsoftCredentials.$inferSelect
): MicrosoftCreds {
  return {
    tenantId: row.tenantId,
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

export async function getMicrosoftCredentials(
  organizationId: string,
  opts?: { agendaId?: string | null; exact?: boolean }
): Promise<MicrosoftCreds | null> {
  const db = getDb();
  const agendaId = opts?.agendaId || null;

  if (agendaId) {
    const specific = await db
      .select()
      .from(schema.microsoftCredentials)
      .where(
        scoped(
          schema.microsoftCredentials.organizationId,
          organizationId,
          eq(schema.microsoftCredentials.agendaId, agendaId)
        )
      )
      .limit(1);
    if (specific[0]) return rowToCreds(specific[0]);
    if (opts?.exact) return null;
  }

  const globalRows = await db
    .select()
    .from(schema.microsoftCredentials)
    .where(
      scoped(
        schema.microsoftCredentials.organizationId,
        organizationId,
        isNull(schema.microsoftCredentials.agendaId)
      )
    )
    .limit(1);
  return globalRows[0] ? rowToCreds(globalRows[0]) : null;
}

export async function saveMicrosoftCredentials(input: {
  organizationId: string;
  agendaId?: string | null;
  tenantId?: string | null;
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
    tenantId: input.tenantId?.trim() || "common",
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
    .select({ id: schema.microsoftCredentials.id })
    .from(schema.microsoftCredentials)
    .where(
      scoped(
        schema.microsoftCredentials.organizationId,
        input.organizationId,
        agendaId
          ? eq(schema.microsoftCredentials.agendaId, agendaId)
          : isNull(schema.microsoftCredentials.agendaId)
      )
    )
    .limit(1);

  if (existing[0]) {
    await db
      .update(schema.microsoftCredentials)
      .set({ ...values, updatedAt: new Date() })
      .where(
        and(
          eq(schema.microsoftCredentials.id, existing[0].id),
          eq(schema.microsoftCredentials.organizationId, input.organizationId)
        )
      );
  } else {
    await db.insert(schema.microsoftCredentials).values({
      id: newId("microsoftCredentials"),
      organizationId: input.organizationId,
      agendaId,
      ...values,
    });
  }
  clearMicrosoftTokenCache();
}

export async function deleteMicrosoftCredentials(
  organizationId: string,
  agendaId?: string | null
): Promise<void> {
  const db = getDb();
  await db
    .delete(schema.microsoftCredentials)
    .where(
      scoped(
        schema.microsoftCredentials.organizationId,
        organizationId,
        agendaId
          ? eq(schema.microsoftCredentials.agendaId, agendaId)
          : isNull(schema.microsoftCredentials.agendaId)
      )
    );
  clearMicrosoftTokenCache();
}

export async function markMicrosoftError(
  organizationId: string,
  agendaId?: string | null
): Promise<void> {
  const db = getDb();
  await db
    .update(schema.microsoftCredentials)
    .set({ status: "error", updatedAt: new Date() })
    .where(
      scoped(
        schema.microsoftCredentials.organizationId,
        organizationId,
        agendaId
          ? eq(schema.microsoftCredentials.agendaId, agendaId)
          : isNull(schema.microsoftCredentials.agendaId)
      )
    );
}

export function secretLast4(secret: string): string {
  return secret.slice(-4);
}

type CachedToken = { token: string; expiresAtMs: number };

const globalForMs = globalThis as unknown as {
  __microsoftTokens?: Map<string, CachedToken>;
};

function tokenCache(): Map<string, CachedToken> {
  if (!globalForMs.__microsoftTokens) {
    globalForMs.__microsoftTokens = new Map();
  }
  return globalForMs.__microsoftTokens;
}

export function getCachedMicrosoftToken(key: string): string | null {
  const hit = tokenCache().get(key);
  if (!hit) return null;
  if (hit.expiresAtMs <= Date.now()) {
    tokenCache().delete(key);
    return null;
  }
  return hit.token;
}

export function setCachedMicrosoftToken(
  key: string,
  token: string,
  expiresInSeconds: number
): void {
  const ttl = Math.max(30, expiresInSeconds - 60) * 1000;
  tokenCache().set(key, { token, expiresAtMs: Date.now() + ttl });
}

export function clearMicrosoftTokenCache(): void {
  tokenCache().clear();
}
