import { createHash } from "node:crypto";
import { getEnv } from "@/lib/env";
import type { SlotUtc } from "@/lib/time/slots";
import {
  ConnectorError,
  type AgendaConnector,
  type MeetingRequest,
  type MeetingResult,
  type TestConnectionResult,
} from "@/server/agenda/connectors/types";
import {
  getCachedMicrosoftToken,
  setCachedMicrosoftToken,
  type MicrosoftCreds,
} from "@/server/agenda/connectors/microsoft-credentials";

export const MICROSOFT_SCOPE = "offline_access Calendars.ReadWrite";

function claveDeToken(creds: MicrosoftCreds): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        creds.tenantId || "common",
        creds.clientId,
        creds.clientSecret,
        creds.refreshToken,
      ])
    )
    .digest("hex");
}

async function getAccessToken(creds: MicrosoftCreds): Promise<string> {
  const key = claveDeToken(creds);
  const cached = getCachedMicrosoftToken(key);
  if (cached) return cached;

  const tenant = encodeURIComponent(creds.tenantId?.trim() || "common");
  let res: Response;
  try {
    res = await fetch(
      `${getEnv().MICROSOFT_OAUTH_BASE_URL}/${tenant}/oauth2/v2.0/token`,
      {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: creds.clientId,
          client_secret: creds.clientSecret,
          refresh_token: creds.refreshToken,
          grant_type: "refresh_token",
          scope: MICROSOFT_SCOPE,
        }).toString(),
      }
    );
  } catch (err) {
    throw new ConnectorError(
      "microsoft",
      `No se pudo contactar a Microsoft: ${err}`
    );
  }

  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new ConnectorError(
      "microsoft",
      `Microsoft rechazó el refresh token: ${detail}`,
      {
        status: res.status,
        isAuthError: res.status === 401 || res.status === 400,
      }
    );
  }

  const data = (await res.json().catch(() => null)) as {
    access_token?: string;
    expires_in?: number;
  } | null;
  if (!data?.access_token) {
    throw new ConnectorError(
      "microsoft",
      "Microsoft no devolvió un token de acceso"
    );
  }
  setCachedMicrosoftToken(key, data.access_token, data.expires_in ?? 3600);
  return data.access_token;
}

async function microsoftFetch(
  creds: MicrosoftCreds,
  path: string,
  init: RequestInit & { allow404?: boolean } = {}
): Promise<unknown> {
  const token = await getAccessToken(creds);
  let res: Response;
  try {
    res = await fetch(`${getEnv().MICROSOFT_GRAPH_BASE_URL}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        "content-type": "application/json",
        ...(init.headers ?? {}),
      },
    });
  } catch (err) {
    throw new ConnectorError(
      "microsoft",
      `No se pudo contactar a Microsoft Graph: ${err}`
    );
  }

  if (res.status === 404 && init.allow404) return null;
  if (res.status === 204) return null;
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new ConnectorError(
      "microsoft",
      `Microsoft respondió ${res.status}: ${detail}`,
      { status: res.status }
    );
  }
  return await res.json().catch(() => null);
}

function calendarBasePath(creds: MicrosoftCreds): string {
  const cal = creds.calendarId?.trim();
  if (!cal || cal === "primary") return "/me/calendar";
  return `/me/calendars/${encodeURIComponent(cal)}`;
}

type MicrosoftEvent = {
  id?: string;
  onlineMeeting?: { joinUrl?: string } | null;
  onlineMeetingUrl?: string | null;
};

function eventDatesUtc(
  startUtc: string,
  durationMinutes: number
): { start: { dateTime: string; timeZone: string }; end: { dateTime: string; timeZone: string } } {
  const start = new Date(startUtc);
  const end = new Date(start.getTime() + durationMinutes * 60_000);
  return {
    start: { dateTime: start.toISOString(), timeZone: "UTC" },
    end: { dateTime: end.toISOString(), timeZone: "UTC" },
  };
}

export const microsoftConnector: AgendaConnector<MicrosoftCreds> = {
  id: "microsoft",
  requiresCredentials: true,

  async createMeeting(
    creds: MicrosoftCreds,
    req: MeetingRequest
  ): Promise<MeetingResult> {
    const dates = eventDatesUtc(req.startUtc, req.durationMinutes);
    const basePayload = {
      subject: req.topic,
      body: req.notes
        ? { contentType: "text", content: req.notes }
        : undefined,
      ...dates,
    };

    const wantVideo = req.includeVideoLink !== false;
    let created: MicrosoftEvent | null = null;
    if (!wantVideo) {
      created = (await microsoftFetch(
        creds,
        `${calendarBasePath(creds)}/events`,
        {
          method: "POST",
          body: JSON.stringify(basePayload),
        }
      )) as MicrosoftEvent | null;
      return { externalId: created?.id ?? null, joinUrl: null };
    }

    try {
      created = (await microsoftFetch(
        creds,
        `${calendarBasePath(creds)}/events`,
        {
          method: "POST",
          body: JSON.stringify({ ...basePayload, isOnlineMeeting: true }),
        }
      )) as MicrosoftEvent | null;
    } catch (err) {
      // Cuentas personales de Outlook.com sin Teams pueden devolver 400 si
      // se pide `isOnlineMeeting: true`: reintentamos una vez como evento normal.
      if (err instanceof ConnectorError && err.status === 400) {
        created = (await microsoftFetch(
          creds,
          `${calendarBasePath(creds)}/events`,
          {
            method: "POST",
            body: JSON.stringify(basePayload),
          }
        )) as MicrosoftEvent | null;
      } else {
        throw err;
      }
    }

    return {
      externalId: created?.id ?? null,
      joinUrl:
        created?.onlineMeeting?.joinUrl ?? created?.onlineMeetingUrl ?? null,
    };
  },

  async updateMeeting(
    creds: MicrosoftCreds,
    externalId: string,
    req: Pick<MeetingRequest, "startUtc" | "durationMinutes" | "timezone">
  ): Promise<void> {
    await microsoftFetch(
      creds,
      `/me/events/${encodeURIComponent(externalId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(eventDatesUtc(req.startUtc, req.durationMinutes)),
      }
    );
  },

  async deleteMeeting(creds: MicrosoftCreds, externalId: string): Promise<void> {
    await microsoftFetch(
      creds,
      `/me/events/${encodeURIComponent(externalId)}`,
      { method: "DELETE", allow404: true }
    );
  },

  async testConnection(creds: MicrosoftCreds): Promise<TestConnectionResult> {
    try {
      const calLabel = creds.calendarId?.trim() || "primary";
      await microsoftFetch(
        creds,
        `${calendarBasePath(creds)}/events?$top=1&$select=id,subject`
      );
      return { ok: true, detail: calLabel };
    } catch (err) {
      return {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : "No se pudo conectar con Microsoft 365",
      };
    }
  },
};

export type MicrosoftBusyEventItem = {
  id?: string;
  isCancelled?: boolean;
  showAs?: string;
  start?: { dateTime?: string; timeZone?: string };
  end?: { dateTime?: string; timeZone?: string };
};

function parseGraphUtc(dateTime?: string): number {
  if (!dateTime) return Number.NaN;
  const hasOffset = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(dateTime);
  return Date.parse(hasOffset ? dateTime : `${dateTime}Z`);
}

/**
 * PURA: convierte eventos de Outlook / Microsoft Graph en intervalos ocupados UTC.
 */
export function microsoftEventsToBusySlots(
  items: MicrosoftBusyEventItem[],
  excludeExternalId?: string | null
): SlotUtc[] {
  const out: SlotUtc[] = [];
  for (const item of items) {
    if (item.isCancelled) continue;
    if (item.showAs === "free") continue;
    if (excludeExternalId && item.id === excludeExternalId) continue;

    const startMs = parseGraphUtc(item.start?.dateTime);
    const endMs = parseGraphUtc(item.end?.dateTime);
    if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
      continue;
    }
    out.push({
      startUtc: new Date(startMs).toISOString(),
      endUtc: new Date(endMs).toISOString(),
    });
  }
  return out;
}

const DEFAULT_BUSY_TIMEOUT_MS = 4000;
const BUSY_CACHE_TTL_MS = 30_000;

type CachedBusyEntry = { slots: SlotUtc[]; expiresAtMs: number };
const globalForMsBusy = globalThis as unknown as {
  __microsoftBusyCache?: Map<string, CachedBusyEntry>;
};

function busyCache(): Map<string, CachedBusyEntry> {
  if (!globalForMsBusy.__microsoftBusyCache) {
    globalForMsBusy.__microsoftBusyCache = new Map();
  }
  return globalForMsBusy.__microsoftBusyCache;
}

export function getCachedMicrosoftBusy(key: string): SlotUtc[] | null {
  const hit = busyCache().get(key);
  if (!hit) return null;
  if (hit.expiresAtMs <= Date.now()) {
    busyCache().delete(key);
    return null;
  }
  return hit.slots;
}

export function setCachedMicrosoftBusy(
  key: string,
  slots: SlotUtc[],
  ttlMs = BUSY_CACHE_TTL_MS
): void {
  busyCache().set(key, { slots, expiresAtMs: Date.now() + ttlMs });
}

export function clearMicrosoftBusyCache(orgPrefix?: string): void {
  const cache = busyCache();
  if (!orgPrefix) {
    cache.clear();
    return;
  }
  const prefix = `${orgPrefix}:`;
  for (const k of cache.keys()) {
    if (k.startsWith(prefix)) cache.delete(k);
  }
}

export async function getMicrosoftBusyIntervals(
  creds: MicrosoftCreds,
  opts: {
    fromUtc: Date;
    toUtc: Date;
    excludeExternalId?: string | null;
    timeoutMs?: number;
  }
): Promise<SlotUtc[]> {
  const qs = new URLSearchParams({
    startDateTime: opts.fromUtc.toISOString(),
    endDateTime: opts.toUtc.toISOString(),
    $top: "250",
    $select: "id,start,end,showAs,isCancelled",
  });
  const data = (await microsoftFetch(
    creds,
    `${calendarBasePath(creds)}/calendarView?${qs}`,
    {
      headers: { Prefer: 'outlook.timezone="UTC"' },
      signal: AbortSignal.timeout(opts.timeoutMs ?? DEFAULT_BUSY_TIMEOUT_MS),
    }
  )) as { value?: MicrosoftBusyEventItem[] } | null;

  return microsoftEventsToBusySlots(data?.value ?? [], opts.excludeExternalId);
}
