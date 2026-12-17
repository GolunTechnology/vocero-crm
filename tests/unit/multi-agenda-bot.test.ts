import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Agenda } from "@/server/agenda/agendas";
import type { AvailableSlot } from "@/server/agenda/availability";
import { citasEnContexto, type FilaCita } from "@/server/agenda/context";
import { findOffered, type OfferedSlot } from "@/server/agenda/offers";
import { DEFAULT_CALENDAR_SETTINGS } from "@/server/agenda/settings";

const mocks = vi.hoisted(() => ({
  getAgendaById: vi.fn(),
  listAgendas: vi.fn(),
  computeAvailability: vi.fn(),
  getSettings: vi.fn(),
}));

vi.mock("@/server/agenda/agendas", async () => {
  const actual = await vi.importActual<typeof import("@/server/agenda/agendas")>(
    "@/server/agenda/agendas"
  );
  return {
    ...actual,
    getAgendaById: mocks.getAgendaById,
    listAgendas: mocks.listAgendas,
  };
});

vi.mock("@/server/agenda/availability", async () => {
  const actual = await vi.importActual<
    typeof import("@/server/agenda/availability")
  >("@/server/agenda/availability");
  return {
    ...actual,
    computeAvailability: mocks.computeAvailability,
  };
});

vi.mock("@/server/agenda/settings", async () => {
  const actual = await vi.importActual<typeof import("@/server/agenda/settings")>(
    "@/server/agenda/settings"
  );
  return {
    ...actual,
    getSettings: mocks.getSettings,
  };
});

import {
  mergeAgendaSlots,
  queryBotAvailability,
} from "@/server/agenda/bot-availability";

const TZ = "America/Caracas";
const NOW = new Date("2026-10-05T12:00:00.000Z"); // lunes 08:00 en Caracas (UTC-4)

function makeAgenda(id: string, name: string, description: string): Agenda {
  return {
    id,
    organizationId: "org_1",
    name,
    description,
    color: "#2563eb",
    weeklyHours: {
      mon: [{ start: "09:00", end: "12:00" }],
      tue: [{ start: "09:00", end: "12:00" }],
    },
    slotMinutes: 30,
    bufferMinutes: 0,
    minNoticeHours: 0,
    maxDaysAhead: 14,
    timezone: TZ,
    connector: DEFAULT_CALENDAR_SETTINGS.connector,
    meetingLink: null,
    googleCalendarId: null,
    userId: null,
    active: true,
    isDefault: false,
    sortOrder: 0,
    createdAt: "2026-10-01T00:00:00.000Z",
    updatedAt: "2026-10-01T00:00:00.000Z",
  };
}

const LUIS = makeAgenda("agd_luis", "Dr. Luis", "Odontopediatría");
const MARIA = makeAgenda("agd_maria", "Dra. María", "Ortodoncia");
const JESUS = makeAgenda("agd_jesus", "Dr. Jesús", "Implantes dentales");

describe("Slice 3: contexto y ofertas multi-doctor", () => {
  it("citasEnContexto omite agendas si no hay ninguna activa y las incluye cuando existen", () => {
    const base = citasEnContexto([], TZ, NOW);
    expect("agendas" in base).toBe(false);

    const agendas = [LUIS, MARIA, JESUS].map((a) => ({
      id: a.id,
      name: a.name,
      description: a.description,
    }));
    const conPros = citasEnContexto([], TZ, NOW, agendas);
    expect(conPros.agendas).toEqual([
      { id: "agd_luis", name: "Dr. Luis", description: "Odontopediatría" },
      { id: "agd_maria", name: "Dra. María", description: "Ortodoncia" },
      { id: "agd_jesus", name: "Dr. Jesús", description: "Implantes dentales" },
    ]);
  });

  it("etiqueta la cita en contexto con el doctor asignado", () => {
    const fila: FilaCita = {
      id: "bk_1",
      kind: "session",
      status: "agendada",
      isTest: false,
      scheduledAt: new Date("2026-10-05T14:00:00.000Z"),
      durationMinutes: 30,
      meetingLink: null,
      linkPending: false,
      updatedAt: NOW,
      agendaName: "Dra. María",
    };
    const res = citasEnContexto([fila], TZ, NOW);
    expect(res.next?.label).toBe(
      "hoy lunes, 5 de octubre, 10:00 con Dra. María"
    );
  });

  it("findOffered conserva el agendaId de la oferta encontrada", () => {
    const offers: OfferedSlot[] = [
      {
        startUtc: "2026-10-05T13:00:00.000Z",
        label: "lun 5 oct, 09:00 con Dr. Luis",
        agendaId: "agd_luis",
      },
      {
        startUtc: "2026-10-05T14:00:00.000Z",
        label: "lun 5 oct, 10:00 con Dra. María",
        agendaId: "agd_maria",
      },
    ];
    const match = findOffered(offers, "2026-10-05T10:00:00-04:00");
    expect(match?.agendaId).toBe("agd_maria");
  });
});

describe("Slice 3: mergeAgendaSlots y queryBotAvailability", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getSettings.mockResolvedValue({
      ...DEFAULT_CALENDAR_SETTINGS,
      timezone: TZ,
      weeklyHours: LUIS.weeklyHours,
      minNoticeHours: 0,
      maxDaysAhead: 14,
    });
  });

  it("mergeAgendaSlots ordena y deduplica instantes repetidos conservando la primera agenda", () => {
    const s1: AvailableSlot[] = [
      {
        startUtc: "2026-10-05T14:00:00.000Z",
        endUtc: "2026-10-05T14:30:00.000Z",
        label: "lun 5 oct, 10:00 con Dr. Luis",
        agenda: { id: "agd_luis", name: "Dr. Luis" },
      },
    ];
    const s2: AvailableSlot[] = [
      {
        startUtc: "2026-10-05T13:30:00.000Z",
        endUtc: "2026-10-05T14:00:00.000Z",
        label: "lun 5 oct, 09:30 con Dra. María",
        agenda: { id: "agd_maria", name: "Dra. María" },
      },
      {
        startUtc: "2026-10-05T14:00:00.000Z",
        endUtc: "2026-10-05T14:30:00.000Z",
        label: "lun 5 oct, 10:00 con Dra. María",
        agenda: { id: "agd_maria", name: "Dra. María" },
      },
    ];

    const merged = mergeAgendaSlots([s1, s2]);
    expect(merged.map((s) => `${s.startUtc}:${s.agenda?.id}`)).toEqual([
      "2026-10-05T13:30:00.000Z:agd_maria",
      "2026-10-05T14:00:00.000Z:agd_luis",
    ]);
  });

  it("con agendaId devuelve solo huecos de ese doctor y guarda agendaId en offers", async () => {
    mocks.getAgendaById.mockResolvedValue(LUIS);
    mocks.computeAvailability.mockResolvedValue([
      {
        startUtc: "2026-10-05T13:00:00.000Z",
        endUtc: "2026-10-05T13:30:00.000Z",
        label: "lun 5 oct, 09:00",
      },
    ]);

    const res = await queryBotAvailability({
      organizationId: "org_1",
      now: NOW,
      date: null,
      limit: 12,
      perDay: 3,
      days: 5,
      agendaId: "agd_luis",
    });

    expect("notFound" in res).toBe(false);
    if ("notFound" in res) return;
    expect(mocks.computeAvailability).toHaveBeenCalledWith(
      "org_1",
      expect.objectContaining({ agendaId: "agd_luis" })
    );
    expect(res.slots[0]?.agenda).toEqual({ id: "agd_luis", name: "Dr. Luis" });
    expect(res.slots[0]?.label).toBe("lun 5 oct, 09:00 con Dr. Luis");
    expect(res.offers[0]).toEqual({
      startUtc: "2026-10-05T13:00:00.000Z",
      label: "lun 5 oct, 09:00 con Dr. Luis",
      agendaId: "agd_luis",
    });
  });

  it("con agendaId inexistente o pausado devuelve notFound", async () => {
    mocks.getAgendaById.mockResolvedValue(null);
    const missing = await queryBotAvailability({
      organizationId: "org_1",
      now: NOW,
      date: null,
      limit: 12,
      perDay: 3,
      days: 5,
      agendaId: "agd_no",
    });
    expect(missing).toEqual({ notFound: true });

    mocks.getAgendaById.mockResolvedValue({ ...LUIS, active: false });
    const paused = await queryBotAvailability({
      organizationId: "org_1",
      now: NOW,
      date: null,
      limit: 12,
      perDay: 3,
      days: 5,
      agendaId: "agd_luis",
    });
    expect(paused).toEqual({ notFound: true });
  });

  it("sin agendaId mezcla los doctores activos y conserva cada agendaId en offers", async () => {
    mocks.listAgendas.mockResolvedValue([LUIS, MARIA]);
    mocks.computeAvailability.mockImplementation(
      async (_orgId: string, opts: { agendaId?: string | null }) => {
        if (opts.agendaId === "agd_luis") {
          return [
            {
              startUtc: "2026-10-05T13:00:00.000Z",
              endUtc: "2026-10-05T13:30:00.000Z",
              label: "lun 5 oct, 09:00",
            },
          ];
        }
        return [
          {
            startUtc: "2026-10-05T13:00:00.000Z",
            endUtc: "2026-10-05T13:30:00.000Z",
            label: "lun 5 oct, 09:00",
          },
          {
            startUtc: "2026-10-05T14:00:00.000Z",
            endUtc: "2026-10-05T14:30:00.000Z",
            label: "lun 5 oct, 10:00",
          },
        ];
      }
    );

    const res = await queryBotAvailability({
      organizationId: "org_1",
      now: NOW,
      date: null,
      limit: 12,
      perDay: 3,
      days: 5,
      agendaId: null,
    });

    expect("notFound" in res).toBe(false);
    if ("notFound" in res) return;
    expect(res.slots.map((s) => s.agenda?.id)).toEqual([
      "agd_luis",
      "agd_maria",
    ]);
    expect(res.offers.map((o) => o.agendaId)).toEqual([
      "agd_luis",
      "agd_maria",
    ]);
  });

  it("sin agendaId ni agendas activas mantiene el formato clásico sin propiedad agenda", async () => {
    mocks.listAgendas.mockResolvedValue([]);
    mocks.computeAvailability.mockResolvedValue([
      {
        startUtc: "2026-10-05T13:00:00.000Z",
        endUtc: "2026-10-05T13:30:00.000Z",
        label: "lun 5 oct, 09:00",
      },
    ]);

    const res = await queryBotAvailability({
      organizationId: "org_1",
      now: NOW,
      date: null,
      limit: 12,
      perDay: 3,
      days: 5,
      agendaId: null,
    });

    expect("notFound" in res).toBe(false);
    if ("notFound" in res) return;
    expect("agenda" in (res.slots[0] ?? {})).toBe(false);
    expect("agendaId" in (res.offers[0] ?? {})).toBe(false);
  });
});
