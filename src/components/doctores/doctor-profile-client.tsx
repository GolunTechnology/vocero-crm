"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  CalendarClock,
  KeyRound,
  MessageSquareText,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  UserCog,
} from "lucide-react";
import { ContactAvatar } from "@/components/avatar";
import { AgendaClient } from "@/components/settings/agenda-client";
import { Badge } from "@/components/ui/badge";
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
import { Textarea } from "@/components/ui/textarea";
import { roleLabel } from "@/lib/auth/roles";
import { cn } from "@/lib/utils";

type AgendaSummary = {
  id: string;
  name: string;
  color: string;
  description: string | null;
  userId: string | null;
};

export type DoctorProfileMember = {
  id: string;
  userId: string;
  role: string;
  name: string;
  email: string;
  slug: string;
  createdAt: string;
  agenda: {
    id: string;
    name: string;
    color: string;
    description: string | null;
  } | null;
};

type KbEntry = {
  id: string;
  agendaId: string | null;
  kind: "qa" | "block";
  question: string | null;
  answer: string | null;
  content: string | null;
};

type BookingRow = {
  id: string;
  kind: "session" | "block";
  status: string;
  scheduledAtUtc: string;
  durationMinutes: number;
  date: string;
  time: string;
  conversationId: string | null;
  notes: string | null;
  contact: { id: string; name: string } | null;
};

type TabKey = "cuenta" | "conocimiento" | "agenda" | "citas";

function randomPassword(): string {
  const alphabet = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint32Array(14);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

export function DoctorProfileClient({
  agendaFeatureEnabled,
  initialMember,
  initialAgendas,
}: {
  agendaFeatureEnabled: boolean;
  initialMember: DoctorProfileMember;
  initialAgendas: AgendaSummary[];
}) {
  const router = useRouter();
  const [tab, setTab] = useState<TabKey>("cuenta");
  const [member, setMember] = useState<DoctorProfileMember>(initialMember);
  const [agendas, setAgendas] = useState<AgendaSummary[]>(initialAgendas);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (
      agendaFeatureEnabled &&
      (params.has("google_oauth") || params.get("tab") === "agenda")
    ) {
      setTab("agenda");
    }
  }, [agendaFeatureEnabled]);

  // Cuenta y perfil
  const [name, setName] = useState(initialMember.name);
  const [email, setEmail] = useState(initialMember.email);
  const [role, setRole] = useState<"member" | "doctor">(
    initialMember.role === "doctor" ? "doctor" : "member"
  );
  const [agendaId, setAgendaId] = useState(initialMember.agenda?.id ?? "");
  const [savingAccount, setSavingAccount] = useState(false);
  const [creatingAgenda, setCreatingAgenda] = useState(false);
  const [accountMsg, setAccountMsg] = useState<{
    kind: "ok" | "error";
    text: string;
  } | null>(null);

  // Contraseña
  const [newPassword, setNewPassword] = useState("");
  const [savingPass, setSavingPass] = useState(false);
  const [savedPassword, setSavedPassword] = useState<string | null>(null);
  const [passError, setPassError] = useState<string | null>(null);

  // Conocimiento (KB)
  const [kbEntries, setKbEntries] = useState<KbEntry[]>([]);
  const [kbLoading, setKbLoading] = useState(false);
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [blockText, setBlockText] = useState("");
  const [kbBusy, setKbBusy] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editQuestion, setEditQuestion] = useState("");
  const [editAnswer, setEditAnswer] = useState("");
  const [editContent, setEditContent] = useState("");

  // Citas
  const [bookings, setBookings] = useState<BookingRow[] | null>(null);

  const activeAgendaId = member.agenda?.id ?? null;

  const loadKb = useCallback(async (targetAgendaId: string | null) => {
    if (!targetAgendaId) {
      setKbEntries([]);
      return;
    }
    setKbLoading(true);
    const res = await fetch(
      `/api/kb?agendaId=${encodeURIComponent(targetAgendaId)}`
    ).catch(() => null);
    setKbLoading(false);
    if (res?.ok) {
      const data = (await res.json()) as { entries: KbEntry[] };
      setKbEntries(data.entries);
    }
  }, []);

  const loadBookings = useCallback(async (targetAgendaId: string | null) => {
    if (!targetAgendaId) {
      setBookings([]);
      return;
    }
    setBookings(null);
    const from = new Date().toISOString().slice(0, 10);
    const to = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
    const res = await fetch(
      `/api/bookings?agendaId=${encodeURIComponent(targetAgendaId)}&from=${from}&to=${to}`
    ).catch(() => null);
    if (res?.ok) {
      const data = (await res.json()) as { bookings: BookingRow[] };
      setBookings(data.bookings);
    } else {
      setBookings([]);
    }
  }, []);

  useEffect(() => {
    if (tab === "conocimiento") void loadKb(activeAgendaId);
    if (tab === "citas" && agendaFeatureEnabled) void loadBookings(activeAgendaId);
  }, [tab, activeAgendaId, agendaFeatureEnabled, loadKb, loadBookings]);

  async function refreshTeamState() {
    const [teamRes, agRes] = await Promise.all([
      fetch("/api/settings/team").catch(() => null),
      fetch("/api/calendar/agendas").catch(() => null),
    ]);
    if (agRes?.ok) {
      const data = (await agRes.json()) as { agendas: AgendaSummary[] };
      setAgendas(data.agendas);
    }
    if (teamRes?.ok) {
      const data = (await teamRes.json()) as {
        members: Array<DoctorProfileMember>;
      };
      const found = data.members.find((m) => m.id === member.id);
      if (found) {
        setMember({
          ...found,
          agenda: found.agenda
            ? {
                ...found.agenda,
                description:
                  found.agenda.description ??
                  member.agenda?.description ??
                  null,
              }
            : null,
        });
        setAgendaId(found.agenda?.id ?? "");
      }
    }
  }

  async function saveAccount() {
    setSavingAccount(true);
    setAccountMsg(null);
    const payload: Record<string, unknown> = {
      name: name.trim(),
      email: email.trim(),
    };
    if (member.role !== "owner") {
      payload.role = role;
      payload.agendaId = agendaId || null;
    }

    const res = await fetch(`/api/settings/team/${member.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    }).catch(() => null);
    setSavingAccount(false);

    if (!res?.ok) {
      const data = (await res?.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      setAccountMsg({
        kind: "error",
        text: data?.error?.message ?? "No se pudieron guardar los cambios",
      });
      return;
    }

    setMember((prev) => ({
      ...prev,
      name: name.trim(),
      email: email.trim(),
      role: member.role === "owner" ? prev.role : role,
    }));
    await refreshTeamState();
    setAccountMsg({ kind: "ok", text: "Datos del perfil guardados ✓" });
  }

  async function createAndLinkAgenda() {
    setCreatingAgenda(true);
    setAccountMsg(null);
    const createRes = await fetch("/api/calendar/agendas", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: name.trim() || member.name,
        slotMinutes: 30,
      }),
    }).catch(() => null);

    if (!createRes?.ok) {
      setCreatingAgenda(false);
      const data = (await createRes?.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      setAccountMsg({
        kind: "error",
        text: data?.error?.message ?? "No se pudo crear el calendario",
      });
      return;
    }

    const { agenda } = (await createRes.json()) as { agenda: AgendaSummary };
    const patchBody: Record<string, unknown> = { agendaId: agenda.id };
    if (member.role !== "owner" && member.role !== "doctor") {
      patchBody.role = "doctor";
      setRole("doctor");
    }

    await fetch(`/api/settings/team/${member.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(patchBody),
    }).catch(() => null);

    setCreatingAgenda(false);
    setAgendaId(agenda.id);
    await refreshTeamState();
    setAccountMsg({
      kind: "ok",
      text: `Calendario «${agenda.name}» creado y vinculado ✓`,
    });
  }

  async function savePassword() {
    if (newPassword.length < 8) return;
    setSavingPass(true);
    setPassError(null);
    setSavedPassword(null);
    const res = await fetch(`/api/settings/team/${member.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password: newPassword }),
    }).catch(() => null);
    setSavingPass(false);
    if (!res?.ok) {
      const data = (await res?.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      setPassError(data?.error?.message ?? "No se pudo actualizar la clave");
      return;
    }
    setSavedPassword(newPassword);
    setNewPassword("");
  }

  async function revokeAccess() {
    if (
      !window.confirm(
        `¿Quitar acceso a ${member.name} (${member.email})? Su calendario y citas históricas se conservarán.`
      )
    ) {
      return;
    }
    const res = await fetch(`/api/settings/team/${member.id}`, {
      method: "DELETE",
    }).catch(() => null);
    if (res?.ok) {
      router.push("/settings/team");
    }
  }

  async function addQa() {
    if (!activeAgendaId || !question.trim() || !answer.trim()) return;
    setKbBusy(true);
    await fetch("/api/kb", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: "qa",
        question: question.trim(),
        answer: answer.trim(),
        agendaId: activeAgendaId,
      }),
    }).catch(() => null);
    setKbBusy(false);
    setQuestion("");
    setAnswer("");
    void loadKb(activeAgendaId);
  }

  async function addBlock() {
    if (!activeAgendaId || !blockText.trim()) return;
    setKbBusy(true);
    await fetch("/api/kb", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: "block",
        content: blockText.trim(),
        agendaId: activeAgendaId,
      }),
    }).catch(() => null);
    setKbBusy(false);
    setBlockText("");
    void loadKb(activeAgendaId);
  }

  async function saveEditEntry(entry: KbEntry) {
    setKbBusy(true);
    const payload =
      entry.kind === "qa"
        ? { question: editQuestion.trim(), answer: editAnswer.trim() }
        : { content: editContent.trim() };
    await fetch(`/api/kb/${entry.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    }).catch(() => null);
    setKbBusy(false);
    setEditingId(null);
    void loadKb(activeAgendaId);
  }

  async function deleteEntry(id: string) {
    setKbBusy(true);
    await fetch(`/api/kb/${id}`, { method: "DELETE" }).catch(() => null);
    setKbBusy(false);
    void loadKb(activeAgendaId);
  }

  const kbChars = kbEntries.reduce((acc, e) => {
    if (e.kind === "qa") {
      return acc + (e.question?.length ?? 0) + (e.answer?.length ?? 0);
    }
    return acc + (e.content?.length ?? 0);
  }, 0);

  const tabs: Array<{ key: TabKey; label: string; icon: typeof UserCog }> = [
    { key: "cuenta", label: "Cuenta y perfil", icon: UserCog },
    { key: "conocimiento", label: "Conocimiento (P/R y textos)", icon: Sparkles },
    ...(agendaFeatureEnabled
      ? [
          {
            key: "agenda" as const,
            label: "Agenda y conexiones",
            icon: CalendarClock,
          },
          { key: "citas" as const, label: "Citas", icon: MessageSquareText },
        ]
      : []),
  ];

  return (
    <div className="h-full overflow-y-auto">
      <div className="border-b bg-background px-4 py-4 sm:px-6">
        <div className="mb-3">
          <Link
            href="/settings/team"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Volver a Equipo
          </Link>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <ContactAvatar name={member.name} seed={member.id} size="md" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="truncate text-lg font-bold tracking-tight">
                  {member.name}
                </h1>
                <Badge
                  variant={
                    member.role === "owner"
                      ? "default"
                      : member.role === "doctor"
                        ? "outline"
                        : "secondary"
                  }
                >
                  {roleLabel(member.role)}
                </Badge>
                {member.agenda && (
                  <span className="inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs">
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: member.agenda.color }}
                    />
                    {member.agenda.name}
                  </span>
                )}
              </div>
              <p className="truncate text-xs text-muted-foreground">
                {member.email} · <code>/doctores/{member.slug}</code>
              </p>
            </div>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap gap-1.5">
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = tab === t.key;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setTab(t.key)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors",
                  active
                    ? "border-primary bg-primary text-primary-foreground"
                    : "bg-background text-muted-foreground hover:bg-muted"
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="mx-auto max-w-3xl space-y-6 p-4 sm:p-6">
        {tab === "cuenta" && (
          <>
            <Card>
              <CardHeader>
                <CardTitle>Datos de la cuenta</CardTitle>
                <CardDescription>
                  Edita su nombre, correo, rol de acceso o el calendario
                  vinculado a este perfil.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="doc-name">Nombre</Label>
                    <Input
                      id="doc-name"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="doc-email">Correo</Label>
                    <Input
                      id="doc-email"
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                    />
                  </div>
                </div>

                {member.role !== "owner" && (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="doc-role">Rol de acceso</Label>
                      <select
                        id="doc-role"
                        value={role}
                        onChange={(e) =>
                          setRole(
                            e.target.value === "doctor" ? "doctor" : "member"
                          )
                        }
                        className="h-9 w-full rounded-sm border border-border bg-background px-2.5 text-sm"
                      >
                        <option value="doctor">
                          Doctor (solo su agenda, chats y conocimiento)
                        </option>
                        <option value="member">
                          Equipo / Secretaria (acceso general)
                        </option>
                      </select>
                    </div>

                    {agendaFeatureEnabled && (
                      <div className="space-y-1.5">
                        <Label htmlFor="doc-agenda">Calendario vinculado</Label>
                        <select
                          id="doc-agenda"
                          value={agendaId}
                          onChange={(e) => setAgendaId(e.target.value)}
                          className="h-9 w-full rounded-sm border border-border bg-background px-2.5 text-sm"
                        >
                          <option value="">Sin calendario vinculado</option>
                          {agendas.map((a) => {
                            const taken =
                              Boolean(a.userId) && a.userId !== member.userId;
                            return (
                              <option
                                key={a.id}
                                value={a.id}
                                disabled={taken}
                              >
                                {a.name}
                                {taken ? " (asignado a otro doctor)" : ""}
                              </option>
                            );
                          })}
                        </select>
                      </div>
                    )}
                  </div>
                )}

                {accountMsg && (
                  <p
                    className={
                      accountMsg.kind === "ok"
                        ? "text-sm text-success-text"
                        : "text-sm text-destructive"
                    }
                  >
                    {accountMsg.text}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    disabled={savingAccount || !name.trim() || !email.trim()}
                    onClick={() => void saveAccount()}
                  >
                    {savingAccount ? "Guardando…" : "Guardar cambios"}
                  </Button>
                  {agendaFeatureEnabled &&
                    member.role !== "owner" &&
                    !member.agenda && (
                      <Button
                        type="button"
                        variant="outline"
                        disabled={creatingAgenda}
                        onClick={() => void createAndLinkAgenda()}
                      >
                        <Plus className="h-4 w-4" />
                        {creatingAgenda
                          ? "Creando…"
                          : `Crear calendario para ${name.trim() || member.name}`}
                      </Button>
                    )}
                </div>
              </CardContent>
            </Card>

            {member.role !== "owner" && (
              <Card>
                <CardHeader>
                  <CardTitle>Contraseña temporal</CardTitle>
                  <CardDescription>
                    Asigna una clave nueva para este usuario (se muestra una
                    sola vez tras guardarla).
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="Nueva contraseña (mínimo 8 caracteres)"
                      className="flex-1"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setNewPassword(randomPassword())}
                    >
                      Generar
                    </Button>
                    <Button
                      type="button"
                      disabled={savingPass || newPassword.length < 8}
                      onClick={() => void savePassword()}
                    >
                      <KeyRound className="h-4 w-4" />
                      {savingPass ? "Guardando…" : "Guardar clave"}
                    </Button>
                  </div>
                  {passError && (
                    <p className="text-sm text-destructive">{passError}</p>
                  )}
                  {savedPassword && (
                    <div className="rounded-md border border-success-soft bg-success-tint p-3 text-sm text-success-text">
                      Clave actualizada ✓ — nueva contraseña:{" "}
                      <code>{savedPassword}</code>
                    </div>
                  )}
                </CardContent>
              </Card>
            )}

            {member.role !== "owner" && (
              <Card>
                <CardHeader>
                  <CardTitle>Acceso a la clínica</CardTitle>
                  <CardDescription>
                    Revocar su acceso impide que inicie sesión, conservando su
                    calendario e historial de citas.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <Button
                    type="button"
                    variant="outline"
                    className="text-destructive hover:text-destructive"
                    onClick={() => void revokeAccess()}
                  >
                    <Trash2 className="h-4 w-4" /> Quitar acceso
                  </Button>
                </CardContent>
              </Card>
            )}
          </>
        )}

        {tab === "conocimiento" && (
          <>
            {!activeAgendaId ? (
              <Card>
                <CardHeader>
                  <CardTitle>Sin calendario vinculado todavía</CardTitle>
                  <CardDescription>
                    Para cargar preguntas frecuentes y textos propios de{" "}
                    {member.name}, primero vincula o crea su calendario.
                  </CardDescription>
                </CardHeader>
                <CardContent className="flex flex-wrap gap-2">
                  <Button
                    disabled={creatingAgenda}
                    onClick={() => void createAndLinkAgenda()}
                  >
                    <Plus className="h-4 w-4" />
                    {creatingAgenda
                      ? "Creando…"
                      : `Crear y vincular calendario para ${member.name}`}
                  </Button>
                  <Button variant="outline" onClick={() => setTab("cuenta")}>
                    Ir a Cuenta y perfil
                  </Button>
                </CardContent>
              </Card>
            ) : (
              <Card>
                <CardHeader>
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <CardTitle>
                        Conocimiento de {member.agenda?.name ?? member.name}
                      </CardTitle>
                      <CardDescription>
                        Preguntas frecuentes, precios, requisitos y textos que
                        Nea usará cuando pregunten por este especialista.
                      </CardDescription>
                    </div>
                    <Badge variant="secondary">
                      {kbChars.toLocaleString("es-MX")} caracteres
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-2 rounded-md border p-3">
                    <p className="text-sm font-medium">
                      Nueva pregunta / respuesta (P/R)
                    </p>
                    <Input
                      placeholder="Pregunta (ej. ¿Cuánto cuesta la consulta?)"
                      value={question}
                      onChange={(e) => setQuestion(e.target.value)}
                    />
                    <Textarea
                      rows={2}
                      placeholder="Respuesta"
                      value={answer}
                      onChange={(e) => setAnswer(e.target.value)}
                    />
                    <Button
                      size="sm"
                      disabled={kbBusy || !question.trim() || !answer.trim()}
                      onClick={() => void addQa()}
                    >
                      <Plus className="h-4 w-4" /> Agregar P/R
                    </Button>
                  </div>

                  <div className="space-y-2 rounded-md border p-3">
                    <p className="text-sm font-medium">
                      Nuevo bloque de texto libre
                    </p>
                    <Textarea
                      rows={3}
                      placeholder="Servicios, preparación previa, precios, notas del doctor…"
                      value={blockText}
                      onChange={(e) => setBlockText(e.target.value)}
                    />
                    <Button
                      size="sm"
                      disabled={kbBusy || !blockText.trim()}
                      onClick={() => void addBlock()}
                    >
                      <Plus className="h-4 w-4" /> Agregar bloque
                    </Button>
                  </div>

                  {kbLoading ? (
                    <p className="text-xs text-muted-foreground">Cargando…</p>
                  ) : (
                    <ul className="space-y-2">
                      {kbEntries.map((entry) => {
                        const isEditing = editingId === entry.id;
                        return (
                          <li
                            key={entry.id}
                            className="rounded-md border p-3 text-sm"
                          >
                            {isEditing ? (
                              <div className="space-y-2">
                                {entry.kind === "qa" ? (
                                  <>
                                    <Input
                                      value={editQuestion}
                                      onChange={(e) =>
                                        setEditQuestion(e.target.value)
                                      }
                                    />
                                    <Textarea
                                      rows={2}
                                      value={editAnswer}
                                      onChange={(e) =>
                                        setEditAnswer(e.target.value)
                                      }
                                    />
                                  </>
                                ) : (
                                  <Textarea
                                    rows={3}
                                    value={editContent}
                                    onChange={(e) =>
                                      setEditContent(e.target.value)
                                    }
                                  />
                                )}
                                <div className="flex gap-2">
                                  <Button
                                    size="sm"
                                    disabled={kbBusy}
                                    onClick={() => void saveEditEntry(entry)}
                                  >
                                    Guardar
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => setEditingId(null)}
                                  >
                                    Cancelar
                                  </Button>
                                </div>
                              </div>
                            ) : (
                              <div className="flex items-start gap-2">
                                <div className="min-w-0 flex-1">
                                  {entry.kind === "qa" ? (
                                    <>
                                      <p className="font-medium">
                                        {entry.question}
                                      </p>
                                      <p className="mt-0.5 text-muted-foreground">
                                        {entry.answer}
                                      </p>
                                    </>
                                  ) : (
                                    <p className="whitespace-pre-wrap text-muted-foreground">
                                      {entry.content}
                                    </p>
                                  )}
                                </div>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  aria-label="Editar entrada"
                                  onClick={() => {
                                    setEditingId(entry.id);
                                    setEditQuestion(entry.question ?? "");
                                    setEditAnswer(entry.answer ?? "");
                                    setEditContent(entry.content ?? "");
                                  }}
                                >
                                  <Pencil className="h-4 w-4" />
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  aria-label="Eliminar entrada"
                                  onClick={() => void deleteEntry(entry.id)}
                                >
                                  <Trash2 className="h-4 w-4" />
                                </Button>
                              </div>
                            )}
                          </li>
                        );
                      })}
                      {kbEntries.length === 0 && (
                        <p className="py-2 text-center text-xs text-muted-foreground">
                          Este especialista aún no tiene entradas propias.
                        </p>
                      )}
                    </ul>
                  )}
                </CardContent>
              </Card>
            )}
          </>
        )}

        {tab === "agenda" && agendaFeatureEnabled && (
          <>
            {!activeAgendaId ? (
              <Card>
                <CardHeader>
                  <CardTitle>Sin calendario vinculado todavía</CardTitle>
                  <CardDescription>
                    Crea y vincula un calendario para configurar su horario,
                    color y conexión con Google Calendar, Outlook o Zoom.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <Button
                    disabled={creatingAgenda}
                    onClick={() => void createAndLinkAgenda()}
                  >
                    <Plus className="h-4 w-4" />
                    {creatingAgenda
                      ? "Creando…"
                      : `Crear y vincular calendario para ${member.name}`}
                  </Button>
                </CardContent>
              </Card>
            ) : (
              <AgendaClient
                key={activeAgendaId}
                lockedAgendaId={activeAgendaId}
                onAgendaUpdated={(updated) => {
                  setMember((prev) => ({ ...prev, agenda: updated }));
                  setAgendas((prev) =>
                    prev.map((a) =>
                      a.id === updated.id
                        ? {
                            ...a,
                            name: updated.name,
                            color: updated.color,
                            description: updated.description,
                          }
                        : a
                    )
                  );
                }}
              />
            )}
          </>
        )}

        {tab === "citas" && agendaFeatureEnabled && (
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle>Próximas citas (30 días)</CardTitle>
                  <CardDescription>
                    Citas y bloqueos registrados en el calendario de{" "}
                    {member.agenda?.name ?? member.name}.
                  </CardDescription>
                </div>
                <Link
                  href="/bookings"
                  className="inline-flex h-8 items-center rounded-md border px-3 text-xs font-medium hover:bg-muted"
                >
                  Abrir calendario completo
                </Link>
              </div>
            </CardHeader>
            <CardContent>
              {!activeAgendaId ? (
                <p className="text-sm text-muted-foreground">
                  Este usuario aún no tiene un calendario vinculado.
                </p>
              ) : bookings === null ? (
                <p className="text-sm text-muted-foreground">Cargando citas…</p>
              ) : bookings.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No hay citas ni bloqueos en los próximos 30 días.
                </p>
              ) : (
                <ul className="space-y-2">
                  {bookings.map((b) => (
                    <li
                      key={b.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2.5 text-sm"
                    >
                      <div className="min-w-0">
                        <p className="font-medium">
                          {b.kind === "block"
                            ? b.notes || "Bloqueo de horario"
                            : b.contact?.name ?? "Paciente"}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {b.date} · {b.time} ({b.durationMinutes} min) ·{" "}
                          {b.status}
                        </p>
                      </div>
                      {b.conversationId && (
                        <Link
                          href={`/inbox?conversation=${b.conversationId}`}
                          className="inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium hover:bg-muted"
                        >
                          <MessageSquareText className="h-3.5 w-3.5" /> Abrir chat
                        </Link>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
