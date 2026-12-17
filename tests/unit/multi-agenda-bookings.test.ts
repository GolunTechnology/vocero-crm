import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildCandidateSlots,
  busyForAgenda,
  filterFreeSlots,
  type BusyRow,
} from "@/server/agenda/availability";
import { DEFAULT_CALENDAR_SETTINGS } from "@/server/agenda/settings";

describe("slice 2: aislamiento de disponibilidad por calendario", () => {
  const settings = {
    ...DEFAULT_CALENDAR_SETTINGS,
    timezone: "America/Caracas",
    slotMinutes: 30,
    minNoticeHours: 0,
    weeklyHours: { mon: [{ start: "09:00", end: "11:00" }] },
  };
  const now = new Date("2026-12-21T07:00:00.000Z"); // lunes 03:00 Caracas
  const candidates = buildCandidateSlots(settings, "2026-12-21", "2026-12-21");
  const tenAmUtc = new Date("2026-12-21T14:00:00.000Z"); // 10:00 Caracas

  it("una cita del Dr. Luis a las 10:00 bloquea al Dr. Luis pero deja libre a la Dra. María", () => {
    const rows: BusyRow[] = [
      {
        id: "bk_luis_10",
        kind: "session",
        agendaId: "agd_luis",
        scheduledAt: tenAmUtc,
        durationMinutes: 30,
      },
    ];

    const freeLuis = filterFreeSlots(
      candidates,
      busyForAgenda(rows, { agendaId: "agd_luis" }),
      { now, minNoticeHours: 0, timezone: "America/Caracas" }
    );
    const freeMaria = filterFreeSlots(
      candidates,
      busyForAgenda(rows, { agendaId: "agd_maria" }),
      { now, minNoticeHours: 0, timezone: "America/Caracas" }
    );

    expect(freeLuis.some((s) => s.startUtc === tenAmUtc.toISOString())).toBe(false);
    expect(freeLuis).toHaveLength(3);
    expect(freeMaria.some((s) => s.startUtc === tenAmUtc.toISOString())).toBe(true);
    expect(freeMaria).toHaveLength(4);
  });

  it("bloqueo personal bloquea solo a su doctor; bloqueo general bloquea a todos", () => {
    const rows: BusyRow[] = [
      {
        id: "bk_block_luis",
        kind: "block",
        agendaId: "agd_luis",
        scheduledAt: tenAmUtc,
        durationMinutes: 30,
      },
      {
        id: "bk_block_global",
        kind: "block",
        agendaId: null,
        scheduledAt: new Date("2026-12-21T13:30:00.000Z"), // 09:30 Caracas
        durationMinutes: 30,
      },
    ];

    const freeLuis = filterFreeSlots(
      candidates,
      busyForAgenda(rows, { agendaId: "agd_luis" }),
      { now, minNoticeHours: 0, timezone: "America/Caracas" }
    );
    const freeMaria = filterFreeSlots(
      candidates,
      busyForAgenda(rows, { agendaId: "agd_maria" }),
      { now, minNoticeHours: 0, timezone: "America/Caracas" }
    );

    // Dr. Luis pierde 09:30 (global) y 10:00 (propio)
    expect(freeLuis.map((s) => s.label)).not.toContain(expect.stringContaining("09:30"));
    expect(freeLuis).toHaveLength(2);

    // Dra. María pierde solo 09:30 (global); 10:00 sigue libre
    expect(freeMaria.some((s) => s.startUtc === tenAmUtc.toISOString())).toBe(true);
    expect(freeMaria).toHaveLength(3);
  });

  it("excludeBookingId permite reprogramar sin autobloquearse", () => {
    const rows: BusyRow[] = [
      {
        id: "bk_luis_10",
        kind: "session",
        agendaId: "agd_luis",
        scheduledAt: tenAmUtc,
        durationMinutes: 30,
      },
    ];

    const free = filterFreeSlots(
      candidates,
      busyForAgenda(rows, {
        agendaId: "agd_luis",
        excludeBookingId: "bk_luis_10",
      }),
      { now, minNoticeHours: 0, timezone: "America/Caracas" }
    );
    expect(free.some((s) => s.startUtc === tenAmUtc.toISOString())).toBe(true);
  });
});

describe("slice 2: migración 0036_booking_agenda_id", () => {
  it("existe, está registrada en _journal y reemplaza el índice único por (org, agenda, slot)", () => {
    const root = process.cwd();
    const sqlPath = path.join(root, "drizzle", "0036_booking_agenda_id.sql");
    const journalPath = path.join(root, "drizzle", "meta", "_journal.json");

    expect(fs.existsSync(sqlPath)).toBe(true);
    const sql = fs.readFileSync(sqlPath, "utf8");
    expect(sql).toContain('ALTER TABLE "booking" ADD COLUMN IF NOT EXISTS "agenda_id"');
    expect(sql).toContain('ALTER TABLE "offered_slot" ADD COLUMN IF NOT EXISTS "agenda_id"');
    expect(sql).toContain('DROP INDEX IF EXISTS "booking_org_active_slot_uq"');
    expect(sql).toContain('CREATE UNIQUE INDEX IF NOT EXISTS "booking_org_agenda_active_slot_uq"');
    expect(sql).toContain('COALESCE("agenda_id", \'\')');

    const journal = JSON.parse(fs.readFileSync(journalPath, "utf8")) as {
      entries: { idx: number; tag: string }[];
    };
    const entry = journal.entries.find((e) => e.idx === 36);
    expect(entry).toMatchObject({ idx: 36, tag: "0036_booking_agenda_id" });
  });
});

describe("slice 2: GET /api/bookings?agendaId=", () => {
  const dbState = vi.hoisted(() => ({
    calls: [] as { method: string; args: unknown[] }[],
    rows: [] as unknown[],
    agenda: {
      id: "agd_luis",
      organizationId: "org_a",
      name: "Dr. Luis",
      description: "Odontopediatría",
      color: "#2563eb",
      weeklyHours: { mon: [{ start: "09:00", end: "12:00" }] },
      slotMinutes: 30,
      bufferMinutes: 0,
      minNoticeHours: 2,
      maxDaysAhead: 7,
      timezone: "America/Caracas",
      connector: "enlace-fijo" as const,
      meetingLink: null,
      googleCalendarId: null,
      active: true,
      isDefault: true,
      sortOrder: 0,
      createdAt: "2026-12-17T00:00:00.000Z",
      updatedAt: "2026-12-17T00:00:00.000Z",
    },
  }));

  beforeEach(() => {
    dbState.calls = [];
    dbState.rows = [];
  });

  it("filtra por agendaId y devuelve metadata de agenda en cada cita", async () => {
    vi.resetModules();
    vi.doMock("@/lib/auth/session", () => ({
      UnauthorizedError: class UnauthorizedError extends Error {},
      requireSession: async () => ({
        userId: "usr_1",
        organizationId: "org_a",
        role: "owner",
      }),
      getSessionOrNull: async () => ({
        userId: "usr_1",
        organizationId: "org_a",
        role: "owner",
      }),
    }));
    vi.doMock("@/server/agenda/flag", async (importOriginal) => {
      const original = await importOriginal<typeof import("@/server/agenda/flag")>();
      return { ...original, agendaEnabled: () => true };
    });
    vi.doMock("@/server/agenda/agendas", async (importOriginal) => {
      const original = await importOriginal<typeof import("@/server/agenda/agendas")>();
      return {
        ...original,
        getAgendaById: async (_org: string, id: string) =>
          id === "agd_luis" ? dbState.agenda : null,
      };
    });
    vi.doMock("@/lib/db/tenant", () => ({
      scoped: (_col: unknown, organizationId: string, ...conditions: unknown[]) => ({
        organizationId,
        conditions,
      }),
    }));
    vi.doMock("drizzle-orm", async (importOriginal) => {
      const original = await importOriginal<typeof import("drizzle-orm")>();
      return {
        ...original,
        eq: (col: unknown, val: unknown) => ({ op: "eq", col, val }),
        gte: (_col: unknown, value: unknown) => ({ op: "gte", value }),
        lt: (_col: unknown, value: unknown) => ({ op: "lt", value }),
        asc: () => "asc",
        desc: () => "desc",
      };
    });
    vi.doMock("@/lib/db", async (importOriginal) => {
      const original = await importOriginal<typeof import("@/lib/db")>();
      const builder = () => {
        const b: Record<string, (...args: unknown[]) => unknown> = {};
        for (const m of ["select", "from", "leftJoin", "where", "orderBy"]) {
          b[m] = (...args: unknown[]) => {
            dbState.calls.push({ method: m, args });
            return b;
          };
        }
        b.limit = (n: unknown) => {
          dbState.calls.push({ method: "limit", args: [n] });
          return Promise.resolve(dbState.rows.slice(0, Number(n)));
        };
        return b;
      };
      return { ...original, getDb: () => builder() };
    });

    dbState.rows = [
      {
        booking: {
          id: "bk_1",
          organizationId: "org_a",
          agendaId: "agd_luis",
          kind: "session",
          status: "agendada",
          source: "ai",
          scheduledAt: new Date("2026-12-21T14:00:00.000Z"),
          durationMinutes: 30,
          contactId: "ct_1",
          conversationId: "cv_1",
          connector: "enlace-fijo",
          meetingLink: null,
          linkPending: false,
          isTest: false,
          notes: null,
        },
        contactId: "ct_1",
        contactName: "Ana",
        agendaId: "agd_luis",
        agendaName: "Dr. Luis",
        agendaColor: "#2563eb",
      },
    ];

    const { GET } = await import("@/app/api/bookings/route");
    const res = await GET(
      new Request(
        "http://localhost/api/bookings?from=2026-12-21&to=2026-12-27&agendaId=agd_luis"
      )
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      timezone: string;
      bookings: { id: string; agenda: { id: string; name: string; color: string } }[];
    };
    expect(body.timezone).toBe("America/Caracas");
    expect(body.bookings).toHaveLength(1);
    expect(body.bookings[0]!.agenda).toEqual({
      id: "agd_luis",
      name: "Dr. Luis",
      color: "#2563eb",
    });

    const where = dbState.calls.find((c) => c.method === "where")?.args[0] as {
      conditions: { op: string; val?: unknown }[];
    };
    expect(where.conditions.some((c) => c.op === "eq" && c.val === "agd_luis")).toBe(
      true
    );
  });
});
