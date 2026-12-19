"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import {
  CONNECTOR_META,
  CONNECTOR_ORDER,
  type ConnectorId,
} from "@/lib/agenda-connectors";
import { ConnectorCredentials } from "@/components/settings/connector-credentials";

/**
 * 015 — Ajustes → Agenda: cuándo atiende el negocio (Agenda general o
 * múltiples calendarios por especialista) y cómo se entrega la reunión.
 */

type Interval = { start: string; end: string };
type DayKey = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";
type WeeklyHours = Partial<Record<DayKey, Interval[]>>;

type Settings = {
  weeklyHours: WeeklyHours;
  slotMinutes: number;
  bufferMinutes: number;
  minNoticeHours: number;
  maxDaysAhead: number;
  timezone: string;
  connector: ConnectorId;
  meetingLink: string | null;
  includeVideoLink?: boolean;
};

type GoogleCalendarOption = {
  id: string;
  summary: string;
  primary: boolean;
  backgroundColor: string | null;
};

type AgendaItem = Settings & {
  id: string;
  name: string;
  description: string | null;
  color: string;
  googleCalendarId: string | null;
  active: boolean;
  isDefault: boolean;
  sortOrder: number;
};

const AGENDA_COLORS = [
  "#2563eb",
  "#059669",
  "#d97706",
  "#7c3aed",
  "#db2777",
  "#0891b2",
] as const;

const DAYS: { key: DayKey; label: string }[] = [
  { key: "mon", label: "Lunes" },
  { key: "tue", label: "Martes" },
  { key: "wed", label: "Miércoles" },
  { key: "thu", label: "Jueves" },
  { key: "fri", label: "Viernes" },
  { key: "sat", label: "Sábado" },
  { key: "sun", label: "Domingo" },
];

const DEFAULT_INTERVAL: Interval = { start: "09:00", end: "18:00" };

function toSettings(item: AgendaItem): Settings {
  return {
    weeklyHours: item.weeklyHours,
    slotMinutes: item.slotMinutes,
    bufferMinutes: item.bufferMinutes,
    minNoticeHours: item.minNoticeHours,
    maxDaysAhead: item.maxDaysAhead,
    timezone: item.timezone,
    connector: item.connector,
    meetingLink: item.meetingLink,
    includeVideoLink: item.includeVideoLink !== false,
  };
}

function ColorPicker({
  value,
  onChange,
  label = "Elegir color libre",
}: {
  value: string;
  onChange: (next: string) => void;
  label?: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {AGENDA_COLORS.map((c) => (
        <button
          key={c}
          type="button"
          onClick={() => onChange(c)}
          aria-label={`Color ${c}`}
          className={cn(
            "h-5 w-5 rounded-full border-2 transition-transform",
            value.toLowerCase() === c.toLowerCase()
              ? "scale-110 border-foreground"
              : "border-transparent"
          )}
          style={{ backgroundColor: c }}
        />
      ))}
      <label
        className="inline-flex cursor-pointer items-center gap-1.5 rounded-sm border border-border bg-background px-1.5 py-0.5 text-[11px] text-text-2 hover:bg-accent"
        title={label}
      >
        <input
          type="color"
          aria-label={label}
          value={/^#[0-9a-fA-F]{6}$/.test(value) ? value : AGENDA_COLORS[0]}
          onChange={(e) => onChange(e.target.value)}
          className="h-4 w-5 cursor-pointer border-0 bg-transparent p-0"
        />
        <span className="font-mono uppercase">{value}</span>
      </label>
    </div>
  );
}

export function AgendaClient({
  doctorMode = false,
  lockedAgendaId = null,
  onAgendaUpdated,
}: {
  doctorMode?: boolean;
  lockedAgendaId?: string | null;
  onAgendaUpdated?: (agenda: {
    id: string;
    name: string;
    color: string;
    description: string | null;
  }) => void;
}) {
  const [globalSettings, setGlobalSettings] = useState<Settings | null>(null);
  const [agendas, setAgendas] = useState<AgendaItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Settings | null>(null);
  const [agendaMeta, setAgendaMeta] = useState<{
    name: string;
    description: string;
    color: string;
    active: boolean;
    googleCalendarId: string;
  }>({
    name: "",
    description: "",
    color: AGENDA_COLORS[0],
    active: true,
    googleCalendarId: "",
  });

  const [googleCalendars, setGoogleCalendars] = useState<
    GoogleCalendarOption[]
  >([]);
  const [googleConnected, setGoogleConnected] = useState(false);
  const [googleDefaultCalendarId, setGoogleDefaultCalendarId] =
    useState("primary");
  const [googleScopeLimited, setGoogleScopeLimited] = useState(false);
  const [loadingGoogleCalendars, setLoadingGoogleCalendars] = useState(false);
  const [testingCalendar, setTestingCalendar] = useState(false);
  const [calendarTestMsg, setCalendarTestMsg] = useState<{
    kind: "ok" | "error";
    text: string;
  } | null>(null);

  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [newSlotMinutes, setNewSlotMinutes] = useState(30);
  const [newColor, setNewColor] = useState<string>(AGENDA_COLORS[0]);
  const [createError, setCreateError] = useState<string | null>(null);
  const [creatingBusy, setCreatingBusy] = useState(false);

  const [slots, setSlots] = useState<{ label: string }[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function refreshPreview(agendaId: string | null) {
    setSlots(null);
    const qs = agendaId ? `?agendaId=${encodeURIComponent(agendaId)}` : "";
    const res = await fetch(`/api/calendar/availability${qs}`).catch(
      () => null
    );
    if (!res?.ok) return setSlots([]);
    const data = (await res.json()) as { slots: { label: string }[] };
    setSlots(data.slots.slice(0, 5));
  }

  async function loadGoogleCalendars(agendaId: string | null = selectedId) {
    setLoadingGoogleCalendars(true);
    const qs = agendaId ? `?agendaId=${encodeURIComponent(agendaId)}` : "";
    const res = await fetch(`/api/settings/google/calendars${qs}`).catch(
      () => null
    );
    setLoadingGoogleCalendars(false);
    if (!res?.ok) return;
    const data = (await res.json()) as {
      connected: boolean;
      defaultCalendarId?: string;
      calendars?: GoogleCalendarOption[];
      scopeLimited?: boolean;
    };
    setGoogleConnected(Boolean(data.connected));
    if (data.defaultCalendarId) {
      setGoogleDefaultCalendarId(data.defaultCalendarId);
    }
    setGoogleCalendars(data.calendars ?? []);
    setGoogleScopeLimited(Boolean(data.scopeLimited));
  }

  async function testSelectedGoogleCalendar() {
    setTestingCalendar(true);
    setCalendarTestMsg(null);
    const calId = agendaMeta.googleCalendarId.trim();
    const payload: Record<string, string> = {};
    if (calId) payload.calendarId = calId;
    if (selectedId) payload.agendaId = selectedId;
    const res = await fetch("/api/settings/google/test", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    }).catch(() => null);
    setTestingCalendar(false);
    if (!res?.ok) {
      const data = (await res?.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      setCalendarTestMsg({
        kind: "error",
        text:
          data?.error?.message ??
          "No se pudo acceder a ese calendario. Verifica que esté compartido con la clínica.",
      });
      return;
    }
    const data = (await res.json()) as { detail?: string | null };
    setCalendarTestMsg({
      kind: "ok",
      text: data.detail ? `Conectado: ${data.detail}` : "Calendario accesible",
    });
  }

  const [loadedInit, setLoadedInit] = useState(false);

  useEffect(() => {
    void (async () => {
      const [cfg, ags] = await Promise.all([
        doctorMode ? Promise.resolve(null) : fetch("/api/calendar/settings").catch(() => null),
        fetch("/api/calendar/agendas").catch(() => null),
      ]);
      let loadedGlobal: Settings | null = null;
      if (cfg?.ok) {
        const data = (await cfg.json()) as { settings: Settings };
        loadedGlobal = data.settings;
        setGlobalSettings(loadedGlobal);
      }
      let loadedAgendas: AgendaItem[] = [];
      if (ags?.ok) {
        const data = (await ags.json()) as { agendas: AgendaItem[] };
        loadedAgendas = data.agendas;
        setAgendas(loadedAgendas);
      }
      if (loadedAgendas.length > 0) {
        const target = lockedAgendaId
          ? (loadedAgendas.find((a) => a.id === lockedAgendaId) ?? null)
          : loadedAgendas[0]!;
        if (target) {
          setSelectedId(target.id);
          setDraft(toSettings(target));
          setAgendaMeta({
            name: target.name,
            description: target.description ?? "",
            color: target.color,
            active: target.active,
            googleCalendarId: target.googleCalendarId ?? "",
          });
          void refreshPreview(target.id);
        }
      } else if (!doctorMode && !lockedAgendaId) {
        setSelectedId(null);
        setDraft(loadedGlobal);
        void refreshPreview(null);
      }
      setLoadedInit(true);
    })();
  }, [doctorMode, lockedAgendaId]);

  useEffect(() => {
    if (draft?.connector === "google") {
      void loadGoogleCalendars(selectedId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft?.connector, selectedId]);

  function selectTarget(id: string | null, sourceAgendas = agendas) {
    setError(null);
    setSaved(false);
    setCalendarTestMsg(null);
    setSelectedId(id);
    if (id === null) {
      setDraft(globalSettings);
    } else {
      const found = sourceAgendas.find((a) => a.id === id);
      if (found) {
        setDraft(toSettings(found));
        setAgendaMeta({
          name: found.name,
          description: found.description ?? "",
          color: found.color,
          active: found.active,
          googleCalendarId: found.googleCalendarId ?? "",
        });
      }
    }
    void refreshPreview(id);
  }

  function patch(next: Partial<Settings>) {
    setDraft((s) => (s ? { ...s, ...next } : s));
    setSaved(false);
  }

  function toggleDay(day: DayKey) {
    if (!draft) return;
    const current = draft.weeklyHours[day];
    const weeklyHours = { ...draft.weeklyHours };
    if (current && current.length > 0) delete weeklyHours[day];
    else weeklyHours[day] = [{ ...DEFAULT_INTERVAL }];
    patch({ weeklyHours });
  }

  function setIntervalAt(day: DayKey, index: number, next: Partial<Interval>) {
    if (!draft) return;
    const intervals = [...(draft.weeklyHours[day] ?? [])];
    const current = intervals[index];
    if (!current) return;
    intervals[index] = { ...current, ...next };
    patch({ weeklyHours: { ...draft.weeklyHours, [day]: intervals } });
  }

  function addInterval(day: DayKey) {
    if (!draft) return;
    const intervals = [...(draft.weeklyHours[day] ?? [])];
    intervals.push({ start: "16:00", end: "18:00" });
    patch({ weeklyHours: { ...draft.weeklyHours, [day]: intervals } });
  }

  function removeInterval(day: DayKey, index: number) {
    if (!draft) return;
    const intervals = (draft.weeklyHours[day] ?? []).filter(
      (_, i) => i !== index
    );
    const weeklyHours = { ...draft.weeklyHours };
    if (intervals.length === 0) delete weeklyHours[day];
    else weeklyHours[day] = intervals;
    patch({ weeklyHours });
  }

  async function handleCreateAgenda() {
    const trimmed = newName.trim();
    if (!trimmed) {
      setCreateError("Escribe un nombre para el calendario (ej. Dr. Luis)");
      return;
    }
    setCreatingBusy(true);
    setCreateError(null);
    const res = await fetch("/api/calendar/agendas", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: trimmed,
        description: newDescription.trim() || null,
        slotMinutes: newSlotMinutes,
        color: newColor,
      }),
    }).catch(() => null);
    setCreatingBusy(false);
    if (!res?.ok) {
      const data = (await res?.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      setCreateError(data?.error?.message ?? "No se pudo crear el calendario");
      return;
    }
    const data = (await res.json()) as { agenda: AgendaItem };
    const nextList = [...agendas, data.agenda];
    setAgendas(nextList);
    setCreating(false);
    setNewName("");
    setNewDescription("");
    setNewSlotMinutes(30);
    setNewColor(AGENDA_COLORS[nextList.length % AGENDA_COLORS.length]!);
    selectTarget(data.agenda.id, nextList);
  }

  async function save() {
    if (!draft) return;
    setSaving(true);
    setError(null);
    setSaved(false);

    const commonBody = {
      weeklyHours: draft.weeklyHours,
      slotMinutes: draft.slotMinutes,
      bufferMinutes: draft.bufferMinutes,
      minNoticeHours: draft.minNoticeHours,
      maxDaysAhead: draft.maxDaysAhead,
      timezone: draft.timezone.trim(),
      connector: draft.connector,
      meetingLink: draft.meetingLink?.trim()
        ? draft.meetingLink.trim()
        : null,
      includeVideoLink: draft.includeVideoLink !== false,
    };

    if (selectedId === null) {
      const res = await fetch("/api/calendar/settings", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(commonBody),
      }).catch(() => null);
      setSaving(false);
      if (!res?.ok) {
        const data = (await res?.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setError(data?.error?.message ?? "No se pudo guardar");
        return;
      }
      const data = (await res.json()) as { settings: Settings };
      setGlobalSettings(data.settings);
      setDraft(data.settings);
      setSaved(true);
      void refreshPreview(null);
      return;
    }

    const res = await fetch(`/api/calendar/agendas/${selectedId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ...commonBody,
        name: agendaMeta.name.trim(),
        description: agendaMeta.description.trim() || null,
        color: agendaMeta.color,
        active: agendaMeta.active,
        googleCalendarId: agendaMeta.googleCalendarId.trim() || null,
      }),
    }).catch(() => null);
    setSaving(false);
    if (!res?.ok) {
      const data = (await res?.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      setError(data?.error?.message ?? "No se pudo guardar");
      return;
    }
    const data = (await res.json()) as { agenda: AgendaItem };
    setAgendas((prev) =>
      prev.map((a) => (a.id === data.agenda.id ? data.agenda : a))
    );
    setDraft(toSettings(data.agenda));
    setAgendaMeta({
      name: data.agenda.name,
      description: data.agenda.description ?? "",
      color: data.agenda.color,
      active: data.agenda.active,
      googleCalendarId: data.agenda.googleCalendarId ?? "",
    });
    setSaved(true);
    void refreshPreview(selectedId);
    onAgendaUpdated?.({
      id: data.agenda.id,
      name: data.agenda.name,
      color: data.agenda.color,
      description: data.agenda.description,
    });
  }

  async function handleDeleteSelected() {
    if (!selectedId) return;
    const current = agendas.find((a) => a.id === selectedId);
    if (
      !window.confirm(
        `¿Eliminar el calendario "${current?.name ?? "seleccionado"}"? Las citas ya creadas conservarán su registro.`
      )
    ) {
      return;
    }
    setDeleting(true);
    setError(null);
    const res = await fetch(`/api/calendar/agendas/${selectedId}`, {
      method: "DELETE",
    }).catch(() => null);
    setDeleting(false);
    if (!res?.ok) {
      setError("No se pudo eliminar el calendario");
      return;
    }
    const remaining = agendas.filter((a) => a.id !== selectedId);
    setAgendas(remaining);
    const nextId = remaining[0]?.id ?? null;
    selectTarget(nextId, remaining);
  }

  if (!loadedInit) return <p className="text-sm text-text-3">Cargando…</p>;
  if (!draft) {
    return (
      <div className="max-w-2xl">
        <Card>
          <CardHeader>
            <CardTitle>Mi agenda</CardTitle>
            <CardDescription>
              Tu cuenta aún no tiene un calendario vinculado. Pide al propietario
              o secretaria asignarlo desde Ajustes → Equipo.
            </CardDescription>
          </CardHeader>
        </Card>
      </div>
    );
  }

  const selectedAgenda = selectedId
    ? agendas.find((a) => a.id === selectedId) ?? null
    : null;

  return (
    <div className="max-w-2xl space-y-4">
      {!doctorMode && !lockedAgendaId && (
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>Calendarios / Especialistas</CardTitle>
              <CardDescription>
                Crea un calendario independiente por cada doctor o profesional
                con sus propios horarios y duración.
              </CardDescription>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setCreateError(null);
                setNewColor(
                  AGENDA_COLORS[agendas.length % AGENDA_COLORS.length]!
                );
                setCreating((v) => !v);
              }}
            >
              {creating ? "Cerrar" : "+ Nuevo calendario"}
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => selectTarget(null)}
              className={cn(
                "rounded-sm border px-3 py-1.5 text-sm font-medium transition-colors",
                selectedId === null
                  ? "border-brand bg-brand-tint text-brand-text"
                  : "border-border text-text-2 hover:bg-accent"
              )}
            >
              Agenda general
            </button>
            {agendas.map((ag) => {
              const activeTab = selectedId === ag.id;
              return (
                <button
                  key={ag.id}
                  type="button"
                  onClick={() => selectTarget(ag.id)}
                  className={cn(
                    "inline-flex items-center gap-2 rounded-sm border px-3 py-1.5 text-sm font-medium transition-colors",
                    activeTab
                      ? "border-brand bg-brand-tint text-brand-text"
                      : "border-border text-text-2 hover:bg-accent"
                  )}
                >
                  <span
                    className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: ag.color }}
                  />
                  <span>{ag.name}</span>
                  {!ag.active && (
                    <span className="text-[11px] font-normal text-text-3">
                      (pausado)
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {creating && (
            <div className="space-y-3 rounded-sm border border-border bg-accent/30 p-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="new-ag-name">Nombre / Doctor</Label>
                  <Input
                    id="new-ag-name"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="p. ej. Dr. Luis"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="new-ag-slot">Duración de cita (min)</Label>
                  <Input
                    id="new-ag-slot"
                    type="number"
                    min={10}
                    max={240}
                    value={newSlotMinutes}
                    onChange={(e) =>
                      setNewSlotMinutes(Number(e.target.value) || 30)
                    }
                  />
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="new-ag-desc">Especialidad / Descripción</Label>
                  <Input
                    id="new-ag-desc"
                    value={newDescription}
                    onChange={(e) => setNewDescription(e.target.value)}
                    placeholder="p. ej. Odontopediatría — bebés, niños y adolescentes"
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-text-2">Color:</span>
                  <ColorPicker
                    value={newColor}
                    onChange={setNewColor}
                    label="Elegir color libre para el calendario nuevo"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setCreating(false)}
                  >
                    Cancelar
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={creatingBusy}
                    onClick={handleCreateAgenda}
                  >
                    {creatingBusy ? "Creando…" : "Crear calendario"}
                  </Button>
                </div>
              </div>
              {createError && (
                <p className="text-xs text-destructive">{createError}</p>
              )}
            </div>
          )}
        </CardContent>
      </Card>
      )}

      {selectedAgenda && (
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle>
                {doctorMode ? `Mi calendario (${selectedAgenda.name})` : "Datos del calendario"}
              </CardTitle>
              {!doctorMode && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={deleting}
                  onClick={handleDeleteSelected}
                  className="text-destructive hover:text-destructive"
                >
                  {deleting ? "Eliminando…" : "Eliminar calendario"}
                </Button>
              )}
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="ag-name">Nombre / Doctor</Label>
                <Input
                  id="ag-name"
                  value={agendaMeta.name}
                  onChange={(e) => {
                    setAgendaMeta((m) => ({ ...m, name: e.target.value }));
                    setSaved(false);
                  }}
                />
              </div>
              <div className="space-y-1.5">
                <Label>{doctorMode ? "Color identificador" : "Estado y color"}</Label>
                <div className="flex min-h-9 flex-wrap items-center justify-between gap-2">
                  <ColorPicker
                    value={agendaMeta.color}
                    onChange={(c) => {
                      setAgendaMeta((m) => ({ ...m, color: c }));
                      setSaved(false);
                    }}
                    label="Elegir color libre del calendario"
                  />
                  {!doctorMode && (
                    <label className="flex cursor-pointer items-center gap-1.5 text-xs font-medium">
                      <input
                        type="checkbox"
                        checked={agendaMeta.active}
                        onChange={(e) => {
                          setAgendaMeta((m) => ({
                            ...m,
                            active: e.target.checked,
                          }));
                          setSaved(false);
                        }}
                      />
                      Activo
                    </label>
                  )}
                </div>
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="ag-desc">Especialidad / Descripción</Label>
                <Input
                  id="ag-desc"
                  value={agendaMeta.description}
                  onChange={(e) => {
                    setAgendaMeta((m) => ({
                      ...m,
                      description: e.target.value,
                    }));
                    setSaved(false);
                  }}
                  placeholder="Qué especialidad o servicios atiende (lo lee el agente)"
                />
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Horario de atención</CardTitle>
          <CardDescription>
            En qué franjas puede agendarte un cliente. Las horas son las de tu
            zona; un día sin franjas está cerrado.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {DAYS.map((day) => {
            const intervals = draft.weeklyHours[day.key] ?? [];
            const open = intervals.length > 0;
            return (
              <div
                key={day.key}
                className="flex flex-col gap-1.5 sm:flex-row sm:items-start sm:gap-3"
              >
                <button
                  type="button"
                  onClick={() => toggleDay(day.key)}
                  className={cn(
                    "w-24 shrink-0 rounded-sm px-2 py-1 text-left text-sm font-medium transition-colors sm:mt-1",
                    open
                      ? "bg-brand-tint text-brand-text"
                      : "text-text-3 hover:bg-accent"
                  )}
                >
                  {day.label}
                </button>
                <div className="flex-1 space-y-1.5">
                  {!open && <span className="text-sm text-text-3">Cerrado</span>}
                  {intervals.map((iv, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <Input
                        type="time"
                        value={iv.start}
                        onChange={(e) =>
                          setIntervalAt(day.key, i, { start: e.target.value })
                        }
                        className="min-w-0 flex-1 sm:w-36 sm:flex-none"
                      />
                      <span className="text-text-3">a</span>
                      <Input
                        type="time"
                        value={iv.end}
                        onChange={(e) =>
                          setIntervalAt(day.key, i, { end: e.target.value })
                        }
                        className="min-w-0 flex-1 sm:w-36 sm:flex-none"
                      />
                      <button
                        type="button"
                        onClick={() => removeInterval(day.key, i)}
                        className="text-sm text-text-3 hover:text-foreground"
                        aria-label="Quitar franja"
                      >
                        ×
                      </button>
                    </div>
                  ))}
                  {open && (
                    <button
                      type="button"
                      onClick={() => addInterval(day.key)}
                      className="text-xs text-brand-text hover:underline"
                    >
                      + otra franja
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Cómo se generan los huecos</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <Label htmlFor="slot">Duración de la cita (min)</Label>
            <Input
              id="slot"
              type="number"
              min={10}
              max={240}
              value={draft.slotMinutes}
              onChange={(e) => patch({ slotMinutes: Number(e.target.value) })}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="buffer">Respiro entre citas (min)</Label>
            <Input
              id="buffer"
              type="number"
              min={0}
              max={120}
              value={draft.bufferMinutes}
              onChange={(e) => patch({ bufferMinutes: Number(e.target.value) })}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="notice">Aviso mínimo (horas)</Label>
            <Input
              id="notice"
              type="number"
              min={0}
              max={72}
              value={draft.minNoticeHours}
              onChange={(e) =>
                patch({ minNoticeHours: Number(e.target.value) })
              }
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ahead">Agenda abierta (días)</Label>
            <Input
              id="ahead"
              type="number"
              min={1}
              max={60}
              value={draft.maxDaysAhead}
              onChange={(e) => patch({ maxDaysAhead: Number(e.target.value) })}
            />
          </div>
          <div className="col-span-2 space-y-1.5">
            <Label htmlFor="tz">Zona horaria</Label>
            <Input
              id="tz"
              value={draft.timezone}
              onChange={(e) => patch({ timezone: e.target.value })}
              placeholder="America/Mexico_City"
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Cómo se entrega la reunión</CardTitle>
          <CardDescription>
            El enlace fijo no depende de nadie. Los demás conectan con tu propia
            cuenta del proveedor y, si alguna vez falla, la cita se agenda igual
            y el enlace queda pendiente de reintentar.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          {CONNECTOR_ORDER.map((id) => {
            const meta = CONNECTOR_META[id];
            const active = draft.connector === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => patch({ connector: id })}
                className={cn(
                  "block w-full rounded-sm border px-3 py-2.5 text-left transition-colors",
                  active
                    ? "border-brand bg-brand-tint"
                    : "border-border hover:bg-accent"
                )}
              >
                <span
                  className={cn(
                    "block text-sm font-semibold",
                    active && "text-brand-text"
                  )}
                >
                  {meta.label}
                  {!meta.external && (
                    <span className="ml-2 text-[11px] font-normal text-text-3">
                      sin dependencias
                    </span>
                  )}
                </span>
                <span className="mt-0.5 block text-xs text-text-2">
                  {meta.description}
                </span>
              </button>
            );
          })}

          {(draft.connector === "google" || draft.connector === "microsoft") && (
            <label className="mt-3 flex cursor-pointer items-start gap-2.5 rounded-sm border bg-muted/40 p-3 text-sm">
              <input
                type="checkbox"
                checked={draft.includeVideoLink !== false}
                onChange={(e) => patch({ includeVideoLink: e.target.checked })}
                className="mt-0.5 h-4 w-4 accent-[var(--accent)]"
              />
              <span className="min-w-0">
                <span className="block font-medium">
                  {draft.connector === "microsoft"
                    ? "Incluir enlace de videollamada (Microsoft Teams)"
                    : "Incluir enlace de videollamada (Google Meet)"}
                </span>
                <span className="mt-0.5 block text-xs text-text-2">
                  Desmárcalo para citas presenciales: el evento se crea en el
                  calendario sin enlace de videollamada ni se envía link al
                  paciente por WhatsApp.
                </span>
              </span>
            </label>
          )}
        </CardContent>
      </Card>

      {draft.connector === "enlace-fijo" && (
        <Card>
          <CardHeader>
            <CardTitle>Tu sala de siempre</CardTitle>
            <CardDescription>
              Se comparte tal cual al confirmar una cita. Si lo dejas vacío, las
              citas se agendan igual y sin enlace — nadie promete un enlace que
              no existe.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Input
              value={draft.meetingLink ?? ""}
              onChange={(e) => patch({ meetingLink: e.target.value })}
              placeholder="https://…  (opcional)"
            />
          </CardContent>
        </Card>
      )}

      {selectedAgenda && draft.connector === "google" && (
        <Card>
          <CardHeader>
            <CardTitle>Calendario de Google de {selectedAgenda.name}</CardTitle>
            <CardDescription>
              Elige en qué calendario de Google se leen sus bloqueos externos y
              se crean sus citas. Si lo dejas vacío, usará el calendario por
              defecto de la clínica ({googleDefaultCalendarId}).
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {!googleConnected ? (
              <p className="text-xs text-text-2">
                Conecta primero la cuenta de Google de la clínica en la tarjeta
                «Conectar Google Calendar» de abajo.
              </p>
            ) : (
              <>
                {googleCalendars.length > 0 && (
                  <div className="space-y-1.5">
                    <Label htmlFor="doctor-google-cal-select">
                      Calendarios disponibles en tu cuenta
                    </Label>
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        id="doctor-google-cal-select"
                        value={
                          googleCalendars.some(
                            (c) => c.id === agendaMeta.googleCalendarId
                          )
                            ? agendaMeta.googleCalendarId
                            : ""
                        }
                        onChange={(e) => {
                          setAgendaMeta((m) => ({
                            ...m,
                            googleCalendarId: e.target.value,
                          }));
                          setSaved(false);
                          setCalendarTestMsg(null);
                        }}
                        className="h-9 flex-1 rounded-sm border border-border bg-background px-2.5 text-sm"
                      >
                        <option value="">
                          Por defecto de la clínica ({googleDefaultCalendarId})
                        </option>
                        {googleCalendars.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.summary}
                            {c.primary ? " (Principal)" : ""}
                          </option>
                        ))}
                      </select>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void loadGoogleCalendars()}
                        disabled={loadingGoogleCalendars}
                      >
                        {loadingGoogleCalendars ? "Cargando…" : "Recargar"}
                      </Button>
                    </div>
                  </div>
                )}

                <div className="space-y-1.5">
                  <Label htmlFor="doctor-google-cal-id">
                    ID del calendario de Google
                  </Label>
                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      id="doctor-google-cal-id"
                      value={agendaMeta.googleCalendarId}
                      onChange={(e) => {
                        setAgendaMeta((m) => ({
                          ...m,
                          googleCalendarId: e.target.value,
                        }));
                        setSaved(false);
                        setCalendarTestMsg(null);
                      }}
                      placeholder="doctor@gmail.com o id@group.calendar.google.com"
                      className="flex-1"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void testSelectedGoogleCalendar()}
                      disabled={testingCalendar}
                    >
                      {testingCalendar
                        ? "Probando…"
                        : "Probar este calendario"}
                    </Button>
                  </div>
                  {googleScopeLimited && (
                    <p className="text-xs text-text-3">
                      Tu token actual solo tiene permiso de eventos
                      (calendar.events), así que no podemos listar nombres
                      automáticamente; pega aquí el ID o correo del calendario
                      compartido y pulsa «Probar este calendario».
                    </p>
                  )}
                  {calendarTestMsg && (
                    <p
                      className={
                        calendarTestMsg.kind === "ok"
                          ? "text-xs text-brand-text"
                          : "text-xs text-destructive"
                      }
                    >
                      {calendarTestMsg.text}
                    </p>
                  )}
                </div>
              </>
            )}
          </CardContent>
        </Card>
      )}

      <div className="flex items-center gap-3">
        <Button onClick={save} disabled={saving}>
          {saving ? "Guardando…" : "Guardar"}
        </Button>
        {saved && <span className="text-sm text-brand-text">Guardado</span>}
        {error && <span className="text-sm text-destructive">{error}</span>}
      </div>

      {draft.connector !== "enlace-fijo" && (
        <ConnectorCredentials
          key={`${draft.connector}-${selectedId ?? "global"}`}
          connector={draft.connector}
          agendaId={selectedId}
          agendaName={selectedAgenda?.name ?? null}
          doctorMode={doctorMode}
          onChanged={
            draft.connector === "google"
              ? () => void loadGoogleCalendars(selectedId)
              : undefined
          }
        />
      )}

      <Card>
        <CardHeader>
          <CardTitle>Próximos huecos</CardTitle>
          <CardDescription>
            {selectedAgenda
              ? `Lo que se le ofrecería para ${selectedAgenda.name} ahora mismo.`
              : "Lo que se le ofrecería a un cliente ahora mismo."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {slots === null && <p className="text-sm text-text-3">Calculando…</p>}
          {slots?.length === 0 && (
            <p className="text-sm text-text-3">
              Sin huecos: revisa el horario, el aviso mínimo o si ya está todo
              ocupado.
            </p>
          )}
          {slots && slots.length > 0 && (
            <ul className="space-y-1 text-sm">
              {slots.map((s, i) => (
                <li key={i}>{s.label}</li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
