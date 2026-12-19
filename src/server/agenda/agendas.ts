import { and, asc, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import {
  DEFAULT_CONNECTOR,
  isConnectorId,
  type ConnectorId,
} from "@/lib/agenda-connectors";
import { isValidTimeZone } from "@/lib/time/slots";
import {
  clampInt,
  getSettings,
  LIMITS,
  normalizeLink,
  normalizeWeeklyHours,
  type CalendarSettings,
  type WeeklyHours,
} from "@/server/agenda/settings";

/**
 * Servicio de múltiples calendarios / especialistas por organización.
 * Cada fila en `agenda` conserva la misma forma de disponibilidad que
 * `calendar_settings`, más metadatos del profesional (nombre, especialidad,
 * color y `googleCalendarId` opcional para sincronización en Slice 4).
 */

export const AGENDA_COLORS = [
  "#2563eb",
  "#059669",
  "#d97706",
  "#7c3aed",
  "#db2777",
  "#0891b2",
] as const;

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

export type Agenda = {
  id: string;
  organizationId: string;
  name: string;
  description: string | null;
  color: string;
  weeklyHours: WeeklyHours;
  slotMinutes: number;
  bufferMinutes: number;
  minNoticeHours: number;
  maxDaysAhead: number;
  timezone: string;
  connector: ConnectorId;
  meetingLink: string | null;
  includeVideoLink?: boolean;
  googleCalendarId: string | null;
  userId: string | null;
  active: boolean;
  isDefault: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
};

export type AgendaInput = {
  name?: string;
  description?: string | null;
  color?: string;
  weeklyHours?: unknown;
  slotMinutes?: number;
  bufferMinutes?: number;
  minNoticeHours?: number;
  maxDaysAhead?: number;
  timezone?: string;
  connector?: string;
  meetingLink?: string | null;
  includeVideoLink?: boolean;
  googleCalendarId?: string | null;
  userId?: string | null;
  active?: boolean;
};

export type ValidatedAgendaFields = {
  name: string;
  description: string | null;
  color: string;
  weeklyHours: WeeklyHours;
  slotMinutes: number;
  bufferMinutes: number;
  minNoticeHours: number;
  maxDaysAhead: number;
  timezone: string;
  connector: ConnectorId;
  meetingLink: string | null;
  includeVideoLink: boolean;
  googleCalendarId: string | null;
  active: boolean;
};

export class AgendaError extends Error {
  code: "invalid" | "not_found";

  constructor(code: "invalid" | "not_found", message: string) {
    super(message);
    this.name = "AgendaError";
    this.code = code;
  }
}

export type AgendaFallback = CalendarSettings & {
  name?: string;
  description?: string | null;
  color?: string;
  googleCalendarId?: string | null;
  active?: boolean;
};

/**
 * Valida y normaliza los campos de un calendario a partir de `input` y un
 * `fallback` (defaults globales al crear, o fila existente al editar).
 */
export function validateAgendaFields(
  input: AgendaInput,
  fallback: AgendaFallback
): ValidatedAgendaFields {
  const rawName = input.name !== undefined ? input.name : (fallback.name ?? "");
  const name = typeof rawName === "string" ? rawName.trim() : "";
  if (name.length === 0 || name.length > 80) {
    throw new AgendaError(
      "invalid",
      name.length === 0
        ? "El nombre del calendario es obligatorio"
        : "El nombre del calendario no puede superar 80 caracteres"
    );
  }

  let description: string | null;
  if (input.description === undefined) {
    description = fallback.description ?? null;
  } else if (input.description === null) {
    description = null;
  } else {
    const trimmed = String(input.description).trim();
    if (trimmed.length > 300) {
      throw new AgendaError(
        "invalid",
        "La descripción no puede superar 300 caracteres"
      );
    }
    description = trimmed.length > 0 ? trimmed : null;
  }

  const rawColor =
    input.color !== undefined
      ? input.color
      : (fallback.color ?? AGENDA_COLORS[0]);
  const color = typeof rawColor === "string" ? rawColor.trim() : "";
  if (!HEX_COLOR.test(color)) {
    throw new AgendaError("invalid", "Color inválido (usa formato #RRGGBB)");
  }

  const timezone = input.timezone ?? fallback.timezone;
  if (!isValidTimeZone(timezone)) {
    throw new AgendaError("invalid", `Zona horaria desconocida: ${timezone}`);
  }

  const connector = input.connector ?? fallback.connector;
  if (!isConnectorId(connector)) {
    throw new AgendaError("invalid", `Conector desconocido: ${connector}`);
  }

  const googleCalendarId =
    input.googleCalendarId === undefined
      ? (fallback.googleCalendarId ?? null)
      : normalizeLink(input.googleCalendarId);

  return {
    name,
    description,
    color,
    weeklyHours: normalizeWeeklyHours(
      input.weeklyHours !== undefined ? input.weeklyHours : fallback.weeklyHours
    ),
    slotMinutes: clampInt(
      input.slotMinutes ?? fallback.slotMinutes,
      LIMITS.slotMinutes.min,
      LIMITS.slotMinutes.max
    ),
    bufferMinutes: clampInt(
      input.bufferMinutes ?? fallback.bufferMinutes,
      LIMITS.bufferMinutes.min,
      LIMITS.bufferMinutes.max
    ),
    minNoticeHours: clampInt(
      input.minNoticeHours ?? fallback.minNoticeHours,
      LIMITS.minNoticeHours.min,
      LIMITS.minNoticeHours.max
    ),
    maxDaysAhead: clampInt(
      input.maxDaysAhead ?? fallback.maxDaysAhead,
      LIMITS.maxDaysAhead.min,
      LIMITS.maxDaysAhead.max
    ),
    timezone,
    connector,
    meetingLink: normalizeLink(
      input.meetingLink !== undefined
        ? input.meetingLink
        : fallback.meetingLink
    ),
    includeVideoLink:
      typeof input.includeVideoLink === "boolean"
        ? input.includeVideoLink
        : (fallback.includeVideoLink ?? true),
    googleCalendarId,
    active:
      typeof input.active === "boolean"
        ? input.active
        : (fallback.active ?? true),
  };
}

/** Proyecta una `Agenda` al tipo `CalendarSettings` que consume el motor de huecos. */
export function agendaToSettings(
  item: Pick<
    Agenda,
    | "weeklyHours"
    | "slotMinutes"
    | "bufferMinutes"
    | "minNoticeHours"
    | "maxDaysAhead"
    | "timezone"
    | "connector"
    | "meetingLink"
    | "includeVideoLink"
  >
): CalendarSettings {
  return {
    weeklyHours: item.weeklyHours,
    slotMinutes: item.slotMinutes,
    bufferMinutes: item.bufferMinutes,
    minNoticeHours: item.minNoticeHours,
    maxDaysAhead: item.maxDaysAhead,
    timezone: item.timezone,
    connector: item.connector,
    meetingLink: item.meetingLink,
    includeVideoLink: item.includeVideoLink ?? true,
  };
}

function rowToAgenda(row: typeof schema.agenda.$inferSelect): Agenda {
  return {
    id: row.id,
    organizationId: row.organizationId,
    name: row.name,
    description: row.description,
    color: row.color,
    weeklyHours: normalizeWeeklyHours(row.weeklyHours as WeeklyHours),
    slotMinutes: row.slotMinutes,
    bufferMinutes: row.bufferMinutes,
    minNoticeHours: row.minNoticeHours,
    maxDaysAhead: row.maxDaysAhead,
    timezone: row.timezone,
    connector: isConnectorId(row.connector) ? row.connector : DEFAULT_CONNECTOR,
    meetingLink: row.meetingLink,
    includeVideoLink: row.includeVideoLink,
    googleCalendarId: row.googleCalendarId,
    userId: row.userId ?? null,
    active: row.active,
    isDefault: row.isDefault,
    sortOrder: row.sortOrder,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listAgendas(
  organizationId: string,
  opts?: { onlyActive?: boolean }
): Promise<Agenda[]> {
  const db = getDb();
  const extra = opts?.onlyActive ? eq(schema.agenda.active, true) : undefined;
  const rows = await db
    .select()
    .from(schema.agenda)
    .where(scoped(schema.agenda.organizationId, organizationId, extra))
    .orderBy(asc(schema.agenda.sortOrder), asc(schema.agenda.createdAt));

  return rows.map(rowToAgenda);
}

export async function getAgendaById(
  organizationId: string,
  id: string
): Promise<Agenda | null> {
  const db = getDb();
  const rows = await db
    .select()
    .from(schema.agenda)
    .where(
      scoped(
        schema.agenda.organizationId,
        organizationId,
        eq(schema.agenda.id, id)
      )
    )
    .limit(1);

  return rows[0] ? rowToAgenda(rows[0]) : null;
}

export async function getAgendaByUserId(
  organizationId: string,
  userId: string
): Promise<Agenda | null> {
  const db = getDb();
  const rows = await db
    .select()
    .from(schema.agenda)
    .where(
      scoped(
        schema.agenda.organizationId,
        organizationId,
        eq(schema.agenda.userId, userId)
      )
    )
    .limit(1);

  return rows[0] ? rowToAgenda(rows[0]) : null;
}

export async function createAgenda(
  organizationId: string,
  input: AgendaInput
): Promise<Agenda> {
  const [baseSettings, existing] = await Promise.all([
    getSettings(organizationId),
    listAgendas(organizationId),
  ]);

  const defaultColor = AGENDA_COLORS[existing.length % AGENDA_COLORS.length]!;
  const fields = validateAgendaFields(input, {
    ...baseSettings,
    color: defaultColor,
    active: true,
    googleCalendarId: null,
  });

  const db = getDb();
  const [inserted] = await db
    .insert(schema.agenda)
    .values({
      id: newId("agenda"),
      organizationId,
      ...fields,
      isDefault: existing.length === 0,
      sortOrder: existing.length,
    })
    .returning();

  return rowToAgenda(inserted!);
}

export async function updateAgenda(
  organizationId: string,
  id: string,
  input: AgendaInput
): Promise<Agenda> {
  const current = await getAgendaById(organizationId, id);
  if (!current) {
    throw new AgendaError("not_found", "Calendario no encontrado");
  }

  const fields = validateAgendaFields(input, current);
  const db = getDb();

  let nextUserId: string | null | undefined;
  if (input.userId !== undefined) {
    const trimmedUser = input.userId?.trim() || null;
    if (trimmedUser) {
      const [memberRow] = await db
        .select({ id: schema.member.id })
        .from(schema.member)
        .where(
          and(
            eq(schema.member.organizationId, organizationId),
            eq(schema.member.userId, trimmedUser)
          )
        )
        .limit(1);
      if (!memberRow) {
        throw new AgendaError(
          "invalid",
          "El usuario indicado no pertenece a esta organización"
        );
      }
      const existingOwner = await getAgendaByUserId(organizationId, trimmedUser);
      if (existingOwner && existingOwner.id !== id) {
        throw new AgendaError(
          "invalid",
          "Ese usuario ya está asignado a otro calendario"
        );
      }
    }
    nextUserId = trimmedUser;
  }

  const [updated] = await db
    .update(schema.agenda)
    .set({
      ...fields,
      ...(nextUserId !== undefined ? { userId: nextUserId } : {}),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(schema.agenda.organizationId, organizationId),
        eq(schema.agenda.id, id)
      )
    )
    .returning();

  if (!updated) {
    throw new AgendaError("not_found", "Calendario no encontrado");
  }
  return rowToAgenda(updated);
}

export async function deleteAgenda(
  organizationId: string,
  id: string
): Promise<void> {
  const current = await getAgendaById(organizationId, id);
  if (!current) {
    throw new AgendaError("not_found", "Calendario no encontrado");
  }

  const db = getDb();
  await db.transaction(async (tx) => {
    await tx
      .delete(schema.agenda)
      .where(
        and(
          eq(schema.agenda.organizationId, organizationId),
          eq(schema.agenda.id, id)
        )
      );

    if (current.isDefault) {
      const nextRows = await tx
        .select({ id: schema.agenda.id })
        .from(schema.agenda)
        .where(eq(schema.agenda.organizationId, organizationId))
        .orderBy(asc(schema.agenda.sortOrder), asc(schema.agenda.createdAt))
        .limit(1);

      if (nextRows[0]) {
        await tx
          .update(schema.agenda)
          .set({ isDefault: true, updatedAt: new Date() })
          .where(
            and(
              eq(schema.agenda.organizationId, organizationId),
              eq(schema.agenda.id, nextRows[0].id)
            )
          );
      }
    }
  });
}
