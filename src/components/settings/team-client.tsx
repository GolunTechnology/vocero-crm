"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { KeyRound, SlidersHorizontal, Trash2, UserPlus } from "lucide-react";
import { ContactAvatar } from "@/components/avatar";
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
import { roleLabel } from "@/lib/auth/roles";

type AgendaOption = {
  id: string;
  name: string;
  color: string;
  userId: string | null;
};

type Member = {
  id: string;
  userId: string;
  role: string;
  name: string;
  email: string;
  slug: string;
  createdAt: string;
  agenda: { id: string; name: string; color: string } | null;
};

function randomPassword(): string {
  const alphabet = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint32Array(14);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

export function TeamClient() {
  const [members, setMembers] = useState<Member[]>([]);
  const [agendas, setAgendas] = useState<AgendaOption[]>([]);

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"member" | "doctor">("member");
  const [agendaId, setAgendaId] = useState("");
  const [tempPassword, setTempPassword] = useState("");
  const [created, setCreated] = useState<{
    email: string;
    password: string;
    role: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [resetMemberId, setResetMemberId] = useState<string | null>(null);
  const [resetPasswordVal, setResetPasswordVal] = useState("");
  const [resetSaved, setResetSaved] = useState<{
    email: string;
    password: string;
  } | null>(null);
  const [rowBusyId, setRowBusyId] = useState<string | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);

  const refetch = useCallback(async () => {
    const [teamRes, agendasRes] = await Promise.all([
      fetch("/api/settings/team").catch(() => null),
      fetch("/api/calendar/agendas").catch(() => null),
    ]);
    if (teamRes?.ok) {
      const data = (await teamRes.json()) as { members: Member[] };
      setMembers(data.members);
    }
    if (agendasRes?.ok) {
      const data = (await agendasRes.json()) as { agendas: AgendaOption[] };
      setAgendas(data.agendas);
    }
  }, []);

  useEffect(() => {
    void refetch();
  }, [refetch]);

  async function create() {
    setSaving(true);
    setError(null);
    setCreated(null);
    const res = await fetch("/api/settings/team", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name,
        email,
        password: tempPassword,
        role,
        ...(role === "doctor" && agendaId ? { agendaId } : {}),
      }),
    }).catch(() => null);
    setSaving(false);
    if (!res?.ok) {
      const data = (await res?.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      setError(data?.error?.message ?? "No se pudo crear la cuenta");
      return;
    }
    setCreated({ email, password: tempPassword, role });
    setName("");
    setEmail("");
    setAgendaId("");
    setTempPassword("");
    void refetch();
  }

  async function assignAgenda(member: Member, nextAgendaId: string) {
    setRowBusyId(member.id);
    setRowError(null);
    const res = await fetch(`/api/settings/team/${member.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ agendaId: nextAgendaId || null }),
    }).catch(() => null);
    setRowBusyId(null);
    if (!res?.ok) {
      const data = (await res?.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      setRowError(data?.error?.message ?? "No se pudo asignar el calendario");
      return;
    }
    void refetch();
  }

  async function saveNewPassword(member: Member) {
    if (resetPasswordVal.length < 8) return;
    setRowBusyId(member.id);
    setRowError(null);
    setResetSaved(null);
    const res = await fetch(`/api/settings/team/${member.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password: resetPasswordVal }),
    }).catch(() => null);
    setRowBusyId(null);
    if (!res?.ok) {
      const data = (await res?.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      setRowError(data?.error?.message ?? "No se pudo actualizar la contraseña");
      return;
    }
    setResetSaved({ email: member.email, password: resetPasswordVal });
    setResetMemberId(null);
    setResetPasswordVal("");
  }

  async function revokeAccess(member: Member) {
    if (
      !window.confirm(
        `¿Quitar acceso a ${member.name} (${member.email})? Su calendario y citas históricas se conservarán.`
      )
    ) {
      return;
    }
    setRowBusyId(member.id);
    setRowError(null);
    const res = await fetch(`/api/settings/team/${member.id}`, {
      method: "DELETE",
    }).catch(() => null);
    setRowBusyId(null);
    if (!res?.ok) {
      const data = (await res?.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      setRowError(data?.error?.message ?? "No se pudo quitar el acceso");
      return;
    }
    void refetch();
  }

  const freeAgendas = agendas.filter((a) => !a.userId);

  return (
    <div className="max-w-2xl space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Crear cuenta de equipo o doctor</CardTitle>
          <CardDescription>
            Sin correos ni invitaciones: comparte tú mismo la contraseña
            temporal con tu compañero o especialista (se muestra UNA sola vez).
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="team-name">Nombre</Label>
              <Input
                id="team-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ej. Dr. Luis Pérez"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="team-email">Correo</Label>
              <Input
                id="team-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="doctor@clinica.com"
              />
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="team-role">Rol de acceso</Label>
              <select
                id="team-role"
                value={role}
                onChange={(e) =>
                  setRole(e.target.value === "doctor" ? "doctor" : "member")
                }
                className="h-9 w-full rounded-sm border border-border bg-background px-2.5 text-sm"
              >
                <option value="member">
                  Equipo / Secretaria (bandeja y todos los calendarios)
                </option>
                <option value="doctor">
                  Doctor / Especialista (solo su agenda y su conocimiento)
                </option>
              </select>
            </div>

            {role === "doctor" && (
              <div className="space-y-1.5">
                <Label htmlFor="team-agenda">Calendario asignado</Label>
                <select
                  id="team-agenda"
                  value={agendaId}
                  onChange={(e) => setAgendaId(e.target.value)}
                  className="h-9 w-full rounded-sm border border-border bg-background px-2.5 text-sm"
                >
                  <option value="">Sin calendario asignado (luego)</option>
                  {freeAgendas.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
                {agendas.length === 0 && (
                  <p className="text-xs text-text-3">
                    Primero crea el calendario del doctor en Ajustes → Agenda.
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="team-password">Contraseña temporal</Label>
            <div className="flex gap-2">
              <Input
                id="team-password"
                value={tempPassword}
                onChange={(e) => setTempPassword(e.target.value)}
                placeholder="mínimo 8 caracteres"
              />
              <Button
                type="button"
                variant="outline"
                onClick={() => setTempPassword(randomPassword())}
              >
                Generar
              </Button>
            </div>
          </div>

          {error && <p className="text-sm text-destructive">{error}</p>}
          {created && (
            <div className="rounded-md border border-success-soft bg-success-tint p-3 text-sm">
              <p className="font-medium text-success-text">
                Cuenta de {roleLabel(created.role).toLowerCase()} creada ✓
              </p>
              <p className="mt-1 text-success-text opacity-90">
                Comparte estos datos ahora (no se volverán a mostrar):
                <br />
                <code>{created.email}</code> · contraseña{" "}
                <code>{created.password}</code>
              </p>
            </div>
          )}

          <Button
            disabled={
              saving || !name.trim() || !email.trim() || tempPassword.length < 8
            }
            onClick={() => void create()}
          >
            <UserPlus className="h-4 w-4" />
            {saving ? "Creando…" : "Crear cuenta"}
          </Button>
        </CardContent>
      </Card>

      {resetSaved && (
        <div className="rounded-md border border-success-soft bg-success-tint p-3 text-sm">
          <p className="font-medium text-success-text">
            Contraseña actualizada ✓
          </p>
          <p className="mt-1 text-success-text opacity-90">
            Nueva clave para <code>{resetSaved.email}</code>:{" "}
            <code>{resetSaved.password}</code>
          </p>
        </div>
      )}

      {rowError && <p className="text-sm text-destructive">{rowError}</p>}

      <div className="space-y-2">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          Miembros y doctores ({members.length})
        </p>
        {members.map((m) => {
          const busy = rowBusyId === m.id;
          const isResetting = resetMemberId === m.id;
          return (
            <div
              key={m.id}
              className="space-y-3 rounded-lg border bg-card px-4 py-3"
            >
              <div className="flex flex-wrap items-center gap-3">
                <ContactAvatar name={m.name} seed={m.id} size="sm" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/doctores/${m.slug}`}
                      className="truncate text-sm font-medium hover:text-brand-text hover:underline"
                    >
                      {m.name}
                    </Link>
                    <Badge
                      variant={
                        m.role === "owner"
                          ? "default"
                          : m.role === "doctor"
                            ? "outline"
                            : "secondary"
                      }
                    >
                      {roleLabel(m.role)}
                    </Badge>
                    {m.agenda && (
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-border px-2 py-0.5 text-xs">
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: m.agenda.color }}
                        />
                        {m.agenda.name}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">{m.email}</p>
                </div>

                {m.role !== "owner" && (
                  <div className="flex items-center gap-1.5">
                    <Link
                      href={`/doctores/${m.slug}`}
                      className="inline-flex h-8 items-center gap-1 rounded-md border border-input bg-background px-2.5 text-xs font-medium hover:bg-accent hover:text-accent-foreground"
                    >
                      <SlidersHorizontal className="h-3.5 w-3.5" />
                      Perfil
                    </Link>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onClick={() => {
                        if (isResetting) {
                          setResetMemberId(null);
                          setResetPasswordVal("");
                        } else {
                          setResetMemberId(m.id);
                          setResetPasswordVal(randomPassword());
                        }
                      }}
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                      Clave
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onClick={() => void revokeAccess(m)}
                      className="text-destructive hover:text-destructive"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                )}
              </div>

              {m.role === "doctor" && (
                <div className="flex flex-wrap items-center gap-2 border-t pt-2.5 text-xs">
                  <Label
                    htmlFor={`agenda-select-${m.id}`}
                    className="text-xs text-text-2"
                  >
                    Calendario vinculado:
                  </Label>
                  <select
                    id={`agenda-select-${m.id}`}
                    disabled={busy}
                    value={m.agenda?.id ?? ""}
                    onChange={(e) => void assignAgenda(m, e.target.value)}
                    className="h-8 rounded-sm border border-border bg-background px-2 text-xs"
                  >
                    <option value="">Sin calendario asignado</option>
                    {agendas.map((a) => {
                      const takenByOther =
                        Boolean(a.userId) && a.userId !== m.userId;
                      return (
                        <option
                          key={a.id}
                          value={a.id}
                          disabled={takenByOther}
                        >
                          {a.name}
                          {takenByOther ? " (asignado a otro doctor)" : ""}
                        </option>
                      );
                    })}
                  </select>
                </div>
              )}

              {isResetting && (
                <div className="flex flex-wrap items-center gap-2 border-t pt-2.5">
                  <Input
                    value={resetPasswordVal}
                    onChange={(e) => setResetPasswordVal(e.target.value)}
                    placeholder="Nueva contraseña (mín. 8)"
                    className="h-8 flex-1 text-xs"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setResetPasswordVal(randomPassword())}
                  >
                    Generar
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={busy || resetPasswordVal.length < 8}
                    onClick={() => void saveNewPassword(m)}
                  >
                    Guardar clave
                  </Button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
