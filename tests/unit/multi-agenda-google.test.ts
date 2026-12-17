import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CALENDAR_SETTINGS, type CalendarSettings } from "@/server/agenda/settings";

const mocks = vi.hoisted(() => ({
  getGoogleCredentials: vi.fn(),
  dbRows: [] as unknown[],
}));

vi.mock("@/lib/db", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/db")>();
  return {
    ...original,
    getDb: () => {
      const chain: Record<string, unknown> = {};
      for (const m of ["select", "from", "where", "orderBy", "limit"]) {
        chain[m] = () => chain;
      }
      (chain as { then: unknown }).then = (
        resolve: (v: unknown) => void,
        reject: (e: unknown) => void
      ) => Promise.resolve(mocks.dbRows).then(resolve, reject);
      return chain;
    },
  };
});

vi.mock("@/server/agenda/connectors/google-credentials", async (importOriginal) => {
  const original = await importOriginal<
    typeof import("@/server/agenda/connectors/google-credentials")
  >();
  return {
    ...original,
    getGoogleCredentials: mocks.getGoogleCredentials,
  };
});

import {
  clearGoogleBusyCache,
  getGoogleBusyIntervals,
  googleEventsToBusySlots,
  listGoogleCalendars,
} from "@/server/agenda/connectors/google";
import { clearGoogleTokenCache } from "@/server/agenda/connectors/google-credentials";
import { bindConnector } from "@/server/agenda/connectors";
import { computeAvailability } from "@/server/agenda/availability";

const TZ = "America/Caracas";
const CREDS = {
  clientId: "cid_clinic",
  clientSecret: "sec_clinic",
  refreshToken: "ref_clinic",
  calendarId: "primary",
  status: "connected" as const,
};

function stubGoogleEnv() {
  vi.stubEnv("APP_BASE_URL", "http://localhost:3000");
  vi.stubEnv("DATABASE_URL", "postgresql://t:t@localhost:5432/t");
  vi.stubEnv("BETTER_AUTH_SECRET", "secret-de-test-suficiente");
  vi.stubEnv("ENCRYPTION_KEY", Buffer.alloc(32, 3).toString("base64"));
  vi.stubEnv("META_WEBHOOK_VERIFY_TOKEN", "verify-test");
  vi.stubEnv("GOOGLE_OAUTH_BASE_URL", "https://oauth.test");
  vi.stubEnv("GOOGLE_CAL_BASE_URL", "https://cal.test");
}

describe("Slice 4: googleEventsToBusySlots", () => {
  it("convierte eventos dateTime y día completo, omitiendo cancelados, transparent y excludeExternalId", () => {
    const busy = googleEventsToBusySlots(
      [
        {
          id: "evt_keep",
          status: "confirmed",
          start: { dateTime: "2026-10-05T09:00:00-04:00" },
          end: { dateTime: "2026-10-05T10:00:00-04:00" },
        },
        {
          id: "evt_allday",
          status: "confirmed",
          start: { date: "2026-10-06" },
          end: { date: "2026-10-07" },
        },
        {
          id: "evt_cancelled",
          status: "cancelled",
          start: { dateTime: "2026-10-05T11:00:00-04:00" },
          end: { dateTime: "2026-10-05T12:00:00-04:00" },
        },
        {
          id: "evt_free",
          transparency: "transparent",
          start: { dateTime: "2026-10-05T12:00:00-04:00" },
          end: { dateTime: "2026-10-05T13:00:00-04:00" },
        },
        {
          id: "evt_self",
          status: "confirmed",
          start: { dateTime: "2026-10-05T14:00:00-04:00" },
          end: { dateTime: "2026-10-05T14:30:00-04:00" },
        },
      ],
      TZ,
      "evt_self"
    );

    expect(busy).toEqual([
      {
        startUtc: "2026-10-05T13:00:00.000Z",
        endUtc: "2026-10-05T14:00:00.000Z",
      },
      {
        startUtc: "2026-10-06T04:00:00.000Z",
        endUtc: "2026-10-07T04:00:00.000Z",
      },
    ]);
  });
});

describe("Slice 4: sincronización de Google por doctor", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearGoogleTokenCache();
    clearGoogleBusyCache();
    stubGoogleEnv();
    mocks.dbRows = [];
    mocks.getGoogleCredentials.mockResolvedValue(CREDS);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("reutiliza el mismo token OAuth entre doctores y consulta el calendario específico", async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        urls.push(String(url));
        if (String(url).endsWith("/token")) {
          return Response.json({ access_token: "tok_shared", expires_in: 3600 });
        }
        return Response.json({ items: [] });
      })
    );

    await getGoogleBusyIntervals(
      { ...CREDS, calendarId: "luis@clinic.test" },
      {
        fromUtc: new Date("2026-10-05T04:00:00.000Z"),
        toUtc: new Date("2026-10-06T04:00:00.000Z"),
        timezone: TZ,
      }
    );
    await getGoogleBusyIntervals(
      { ...CREDS, calendarId: "maria@clinic.test" },
      {
        fromUtc: new Date("2026-10-05T04:00:00.000Z"),
        toUtc: new Date("2026-10-06T04:00:00.000Z"),
        timezone: TZ,
      }
    );

    expect(urls.filter((u) => u.endsWith("/token"))).toHaveLength(1);
    expect(urls.some((u) => u.includes("/calendars/luis%40clinic.test/events"))).toBe(true);
    expect(urls.some((u) => u.includes("/calendars/maria%40clinic.test/events"))).toBe(true);
  });

  it("listGoogleCalendars ordena el principal primero y tolera 403 con scopeLimited", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (String(url).endsWith("/token")) {
          return Response.json({ access_token: "tok_1", expires_in: 3600 });
        }
        return Response.json({
          items: [
            { id: "maria@clinic.test", summary: "Dra. María", primary: false },
            { id: "clinic@clinic.test", summary: "Clínica Principal", primary: true },
            { id: "luis@clinic.test", summary: "Dr. Luis", primary: false },
          ],
        });
      })
    );

    const okRes = await listGoogleCalendars(CREDS);
    expect(okRes.scopeLimited).toBe(false);
    expect(okRes.calendars.map((c) => c.id)).toEqual([
      "clinic@clinic.test",
      "luis@clinic.test",
      "maria@clinic.test",
    ]);

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (String(url).endsWith("/token")) {
          return Response.json({ access_token: "tok_1", expires_in: 3600 });
        }
        return new Response("Forbidden", { status: 403 });
      })
    );

    const limited = await listGoogleCalendars(CREDS);
    expect(limited).toEqual({ calendars: [], scopeLimited: true });
  });

  it("bindConnector enruta createMeeting al googleCalendarId del doctor", async () => {
    const postUrls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const u = String(url);
        if (u.endsWith("/token")) {
          return Response.json({ access_token: "tok_1", expires_in: 3600 });
        }
        if ((init?.method ?? "GET") === "POST") {
          postUrls.push(u);
          return Response.json({
            id: "evt_luis_1",
            conferenceData: {
              entryPoints: [{ entryPointType: "video", uri: "https://meet.test/luis" }],
            },
          });
        }
        return Response.json({ items: [] });
      })
    );

    const settings: CalendarSettings = {
      ...DEFAULT_CALENDAR_SETTINGS,
      connector: "google",
      timezone: TZ,
    };
    const bound = await bindConnector("org_1", "google", settings, {
      googleCalendarId: "dr.luis@clinic.test",
    });
    const created = await bound.createMeeting({
      topic: "Cita — Ana (Dr. Luis)",
      startUtc: "2026-10-05T14:00:00.000Z",
      durationMinutes: 30,
      timezone: TZ,
    });

    expect(created.externalId).toBe("evt_luis_1");
    expect(postUrls[0]).toContain("/calendars/dr.luis%40clinic.test/events");
  });

  it("computeAvailability descarta bloqueos del calendario de Google del doctor y hace fail-open si Google cae", async () => {
    const settings: CalendarSettings = {
      ...DEFAULT_CALENDAR_SETTINGS,
      connector: "google",
      timezone: TZ,
      weeklyHours: { mon: [{ start: "09:00", end: "11:00" }] },
      slotMinutes: 60,
      bufferMinutes: 0,
      minNoticeHours: 0,
      maxDaysAhead: 1,
    };
    const now = new Date("2026-10-05T12:00:00.000Z"); // lunes 08:00 Caracas

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (String(url).endsWith("/token")) {
          return Response.json({ access_token: "tok_1", expires_in: 3600 });
        }
        return Response.json({
          items: [
            {
              id: "evt_personal",
              status: "confirmed",
              start: { dateTime: "2026-10-05T09:00:00-04:00" },
              end: { dateTime: "2026-10-05T10:00:00-04:00" },
            },
          ],
        });
      })
    );

    const slots = await computeAvailability("org_1", {
      fromISO: "2026-10-05",
      toISO: "2026-10-05",
      now,
      settings,
      agendaId: "agd_luis",
      googleCalendarId: "dr.luis@clinic.test",
    });
    expect(slots.map((s) => s.startUtc)).toEqual(["2026-10-05T14:00:00.000Z"]);

    clearGoogleBusyCache("org_1");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (String(url).endsWith("/token")) {
          return Response.json({ access_token: "tok_1", expires_in: 3600 });
        }
        throw new Error("Google down");
      })
    );

    const fallbackSlots = await computeAvailability("org_1", {
      fromISO: "2026-10-05",
      toISO: "2026-10-05",
      now,
      settings,
      agendaId: "agd_luis",
      googleCalendarId: "dr.luis@clinic.test",
    });
    expect(fallbackSlots.map((s) => s.startUtc)).toEqual([
      "2026-10-05T13:00:00.000Z",
      "2026-10-05T14:00:00.000Z",
    ]);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
