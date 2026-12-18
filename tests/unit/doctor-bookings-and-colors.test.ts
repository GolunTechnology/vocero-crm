import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  bookingColorStyle,
  bookingTone,
  monthChipStyle,
  type Booking,
} from "@/components/bookings/booking-look";
import { DEFAULT_CALENDAR_SETTINGS } from "@/server/agenda/settings";

const mocks = vi.hoisted(() => ({
  resolveDoctorAgenda: vi.fn(),
  getAgendaById: vi.fn(),
  listBookings: vi.fn(),
  listBookingsInRange: vi.fn(),
  getSettings: vi.fn(),
  createBlock: vi.fn(),
  createSessionBooking: vi.fn(),
  computeAvailability: vi.fn(),
  upsertSettings: vi.fn(),
}));

vi.mock("@/server/auth/doctor", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/server/auth/doctor")>();
  return {
    ...original,
    resolveDoctorAgenda: mocks.resolveDoctorAgenda,
  };
});

vi.mock("@/server/agenda/agendas", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/server/agenda/agendas")>();
  return {
    ...original,
    getAgendaById: mocks.getAgendaById,
  };
});

vi.mock("@/server/agenda/queries", () => ({
  listBookings: mocks.listBookings,
  listBookingsInRange: mocks.listBookingsInRange,
}));

vi.mock("@/server/agenda/settings", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/server/agenda/settings")>();
  return {
    ...original,
    getSettings: mocks.getSettings,
    upsertSettings: mocks.upsertSettings,
  };
});

vi.mock("@/server/agenda/service", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/server/agenda/service")>();
  return {
    ...original,
    createBlock: mocks.createBlock,
    createSessionBooking: mocks.createSessionBooking,
  };
});

vi.mock("@/server/agenda/availability", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/server/agenda/availability")>();
  return {
    ...original,
    computeAvailability: mocks.computeAvailability,
  };
});

import * as bookingsHttp from "@/server/http/bookings";
import * as availHttp from "@/server/http/calendar-availability";
import * as settingsHttp from "@/server/http/calendar-settings";

function makeBooking(over: Partial<Booking> = {}): Booking {
  return {
    id: "bk_1",
    kind: "session",
    status: "agendada",
    source: "ai",
    scheduledAtUtc: "2026-10-05T14:00:00.000Z",
    durationMinutes: 30,
    date: "2026-10-05",
    time: "10:00",
    weekday: "mon",
    conversationId: "cv_1",
    connector: "enlace-fijo",
    meetingLink: null,
    linkPending: false,
    isTest: false,
    notes: null,
    contact: { id: "ct_1", name: "Ana" },
    agenda: { id: "agd_luis", name: "Dr. Luis", color: "#059669" },
    ...over,
  };
}

describe("Slice 7: tarjetas coloreadas por doctor", () => {
  it("pinta fondo suave y borde izquierdo para citas agendadas con doctor", () => {
    const res = bookingColorStyle(makeBooking());
    expect(res.boxClass).toBe("text-foreground");
    expect(res.style?.borderLeftColor).toBe("#059669");
    expect(res.style?.borderLeftWidth).toBe(4);
    expect(String(res.style?.backgroundColor)).toContain("#059669");

    const chip = monthChipStyle(makeBooking());
    expect(chip?.borderLeft).toBe("3px solid #059669");
  });

  it("conserva bookingTone sin estilo inline si no hay agenda o está cancelada", () => {
    const sinAgenda = makeBooking({ agenda: null });
    expect(bookingColorStyle(sinAgenda)).toEqual({
      boxClass: bookingTone(sinAgenda).box,
      style: undefined,
    });
    expect(monthChipStyle(sinAgenda)).toBeUndefined();

    const cancelada = makeBooking({ status: "cancelada" });
    expect(bookingColorStyle(cancelada)).toEqual({
      boxClass: bookingTone(cancelada).box,
      style: undefined,
    });
    expect(monthChipStyle(cancelada)).toBeUndefined();
  });

  it("mantiene tono de estado y agrega borde izquierdo del doctor en realizada/bloqueo", () => {
    const realizada = makeBooking({ status: "realizada" });
    const look = bookingColorStyle(realizada);
    expect(look.boxClass).toBe(bookingTone(realizada).box);
    expect(look.style).toEqual({
      borderLeftColor: "#059669",
      borderLeftWidth: 4,
    });
  });
});

describe("Slice 7: aislamiento en /api/bookings, availability y settings", () => {
  const doctorSession = {
    userId: "usr_luis",
    organizationId: "org_1",
    role: "doctor",
  };
  const agendaLuis = {
    ...DEFAULT_CALENDAR_SETTINGS,
    id: "agd_luis",
    organizationId: "org_1",
    userId: "usr_luis",
    name: "Dr. Luis",
    description: "Odontopediatría",
    color: "#059669",
    googleCalendarId: "luis@clinic.test",
    active: true,
    isDefault: true,
    sortOrder: 0,
    createdAt: "2026-10-01T00:00:00.000Z",
    updatedAt: "2026-10-01T00:00:00.000Z",
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("AGENDA", "on");
    mocks.getSettings.mockResolvedValue(DEFAULT_CALENDAR_SETTINGS);
    mocks.listBookings.mockResolvedValue([]);
    mocks.listBookingsInRange.mockResolvedValue({ bookings: [], truncated: false });
    mocks.computeAvailability.mockResolvedValue([]);
    mocks.createBlock.mockResolvedValue({ id: "bk_blk" });
  });

  it("GET /api/bookings fuerza el agendaId del doctor aunque se pida otro calendario", async () => {
    mocks.resolveDoctorAgenda.mockResolvedValue(agendaLuis);
    const res = await bookingsHttp.GET(
      doctorSession,
      new Request("http://crm.test/api/bookings?from=2026-10-05&to=2026-10-11&agendaId=agd_maria")
    );
    expect(res.status).toBe(200);
    expect(mocks.listBookingsInRange).toHaveBeenCalledWith(
      "org_1",
      { from: "2026-10-05", to: "2026-10-11" },
      expect.objectContaining({ timezone: agendaLuis.timezone }),
      { agendaId: "agd_luis" }
    );
  });

  it("GET /api/bookings sin agenda vinculada devuelve vacío sin consultar citas", async () => {
    mocks.resolveDoctorAgenda.mockResolvedValue(null);
    const res = await bookingsHttp.GET(
      doctorSession,
      new Request("http://crm.test/api/bookings")
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ bookings: [] });
    expect(mocks.listBookings).not.toHaveBeenCalled();
  });

  it("POST /api/bookings fuerza el agendaId propio al crear bloqueos y rechaza sin agenda", async () => {
    mocks.resolveDoctorAgenda.mockResolvedValue(agendaLuis);
    const okRes = await bookingsHttp.POST(
      doctorSession,
      new Request("http://crm.test/api/bookings", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "block",
          agendaId: "agd_maria",
          startUtc: "2026-10-05T14:00:00.000Z",
          durationMinutes: 60,
        }),
      })
    );
    expect(okRes.status).toBe(201);
    expect(mocks.createBlock).toHaveBeenCalledWith(
      expect.objectContaining({ agendaId: "agd_luis" })
    );

    mocks.resolveDoctorAgenda.mockResolvedValue(null);
    const forbiddenRes = await bookingsHttp.POST(
      doctorSession,
      new Request("http://crm.test/api/bookings", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "block",
          startUtc: "2026-10-05T14:00:00.000Z",
          durationMinutes: 60,
        }),
      })
    );
    expect(forbiddenRes.status).toBe(403);
  });

  it("availability solo consulta la agenda propia y settings globales PUT da 403", async () => {
    mocks.resolveDoctorAgenda.mockResolvedValue(agendaLuis);
    const availRes = await availHttp.GET(
      doctorSession,
      new Request("http://crm.test/api/calendar/availability?agendaId=agd_maria")
    );
    expect(availRes.status).toBe(200);
    expect(mocks.computeAvailability).toHaveBeenCalledWith(
      "org_1",
      expect.objectContaining({
        agendaId: "agd_luis",
        googleCalendarId: "luis@clinic.test",
      })
    );

    const putRes = await settingsHttp.PUT(
      doctorSession,
      new Request("http://crm.test/api/calendar/settings", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ slotMinutes: 45 }),
      })
    );
    expect(putRes.status).toBe(403);
  });
});
