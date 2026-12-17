import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  AGENDA_COLORS,
  AgendaError,
  agendaToSettings,
  validateAgendaFields,
} from "@/server/agenda/agendas";
import {
  buildCandidateSlots,
  filterFreeSlots,
} from "@/server/agenda/availability";
import { DEFAULT_CALENDAR_SETTINGS } from "@/server/agenda/settings";

describe("multi-agenda: validación de campos", () => {
  it("crea con defaults heredados, recorta espacios y normaliza campos opcionales", () => {
    const out = validateAgendaFields(
      {
        name: "  Dr. Luis  ",
        description: "  Odontopediatría  ",
        googleCalendarId: "  dr.luis@clinica.com  ",
        meetingLink: "   ",
      },
      DEFAULT_CALENDAR_SETTINGS
    );

    expect(out.name).toBe("Dr. Luis");
    expect(out.description).toBe("Odontopediatría");
    expect(out.googleCalendarId).toBe("dr.luis@clinica.com");
    expect(out.meetingLink).toBeNull();
    expect(out.color).toBe(AGENDA_COLORS[0]);
    expect(out.active).toBe(true);
    expect(out.slotMinutes).toBe(DEFAULT_CALENDAR_SETTINGS.slotMinutes);
  });

  it("rechaza nombre vacío o demasiado largo con AgendaError(invalid)", () => {
    expect(() =>
      validateAgendaFields({ name: "   " }, DEFAULT_CALENDAR_SETTINGS)
    ).toThrow(AgendaError);

    expect(() =>
      validateAgendaFields(
        { name: "x".repeat(81) },
        DEFAULT_CALENDAR_SETTINGS
      )
    ).toThrow(/80 caracteres/);
  });

  it("rechaza zona horaria desconocida, conector inexistente y color inválido", () => {
    expect(() =>
      validateAgendaFields(
        { name: "Dra. María", timezone: "Mars/Olympus" },
        DEFAULT_CALENDAR_SETTINGS
      )
    ).toThrow(/Zona horaria desconocida/);

    expect(() =>
      validateAgendaFields(
        { name: "Dra. María", connector: "inventado" },
        DEFAULT_CALENDAR_SETTINGS
      )
    ).toThrow(/Conector desconocido/);

    expect(() =>
      validateAgendaFields(
        { name: "Dra. María", color: "azul" },
        DEFAULT_CALENDAR_SETTINGS
      )
    ).toThrow(/Color inválido/);
  });

  it("recorta enteros al rango permitido y ordena intervalos semanales", () => {
    const out = validateAgendaFields(
      {
        name: "Dr. Jesús",
        slotMinutes: 5,
        bufferMinutes: 999,
        minNoticeHours: -3,
        maxDaysAhead: 120,
        weeklyHours: {
          mon: [
            { start: "14:00", end: "17:00" },
            { start: "09:00", end: "12:00" },
            { start: "invalido", end: "10:00" },
          ],
          tue: [],
        },
      },
      DEFAULT_CALENDAR_SETTINGS
    );

    expect(out.slotMinutes).toBe(10);
    expect(out.bufferMinutes).toBe(120);
    expect(out.minNoticeHours).toBe(0);
    expect(out.maxDaysAhead).toBe(60);
    expect(out.weeklyHours).toEqual({
      mon: [
        { start: "09:00", end: "12:00" },
        { start: "14:00", end: "17:00" },
      ],
    });
  });
});

describe("multi-agenda: disponibilidad independiente para 3 doctores", () => {
  const now = new Date("2026-12-21T07:00:00.000Z"); // lunes 03:00 America/Caracas
  const from = "2026-12-21"; // lunes
  const to = "2026-12-24"; // jueves

  it("Dr. Luis, Dra. María y Dr. Jesús generan días y duraciones independientes", () => {
    const drLuis = validateAgendaFields(
      {
        name: "Dr. Luis",
        description: "Odontopediatría",
        timezone: "America/Caracas",
        slotMinutes: 30,
        minNoticeHours: 1,
        weeklyHours: {
          mon: [{ start: "09:00", end: "11:00" }],
          wed: [{ start: "09:00", end: "11:00" }],
        },
      },
      DEFAULT_CALENDAR_SETTINGS
    );

    const draMaria = validateAgendaFields(
      {
        name: "Dra. María",
        description: "Ortodoncia",
        timezone: "America/Caracas",
        slotMinutes: 40,
        minNoticeHours: 1,
        weeklyHours: {
          tue: [{ start: "08:30", end: "10:30" }],
          thu: [{ start: "08:30", end: "10:30" }],
        },
      },
      DEFAULT_CALENDAR_SETTINGS
    );

    const drJesus = validateAgendaFields(
      {
        name: "Dr. Jesús",
        description: "Implantes dentales",
        timezone: "America/Caracas",
        slotMinutes: 45,
        minNoticeHours: 1,
        weeklyHours: {
          mon: [{ start: "14:00", end: "17:00" }],
          thu: [{ start: "09:00", end: "12:00" }],
        },
      },
      DEFAULT_CALENDAR_SETTINGS
    );

    const slotsFor = (v: ReturnType<typeof validateAgendaFields>) => {
      const s = agendaToSettings(v);
      const candidates = buildCandidateSlots(s, from, to);
      return filterFreeSlots(candidates, [], {
        now,
        minNoticeHours: s.minNoticeHours,
        timezone: s.timezone,
      });
    };

    const luisSlots = slotsFor(drLuis);
    const mariaSlots = slotsFor(draMaria);
    const jesusSlots = slotsFor(drJesus);

    // Dr. Luis: 4 slots lunes + 4 slots miércoles = 8 slots de 30 min
    expect(luisSlots).toHaveLength(8);
    expect(luisSlots.every((s) => !s.label.includes("mar") && !s.label.includes("jue"))).toBe(true);

    // Dra. María: 3 slots martes + 3 slots jueves = 6 slots de 40 min
    expect(mariaSlots).toHaveLength(6);
    expect(mariaSlots.every((s) => s.label.includes("mar") || s.label.includes("jue"))).toBe(true);

    // Dr. Jesús: 4 slots lunes tarde + 4 slots jueves mañana = 8 slots de 45 min
    expect(jesusSlots).toHaveLength(8);
    expect(jesusSlots[0]?.label).toContain("14:00");
  });
});

describe("multi-agenda: migración 0035", () => {
  it("existe, es idempotente y está registrada en drizzle/meta/_journal.json", () => {
    const root = process.cwd();
    const sqlPath = path.join(root, "drizzle", "0035_multi_agenda.sql");
    const journalPath = path.join(root, "drizzle", "meta", "_journal.json");

    expect(fs.existsSync(sqlPath)).toBe(true);
    const sql = fs.readFileSync(sqlPath, "utf8");
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS "agenda"');
    expect(sql).toContain("duplicate_object");
    expect(sql).toContain('CREATE INDEX IF NOT EXISTS "agenda_org_idx"');

    const journal = JSON.parse(fs.readFileSync(journalPath, "utf8")) as {
      entries: { idx: number; tag: string }[];
    };
    const entry = journal.entries.find((e) => e.idx === 35);
    expect(entry).toMatchObject({ idx: 35, tag: "0035_multi_agenda" });
  });
});
