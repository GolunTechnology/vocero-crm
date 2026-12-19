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
import { CONNECTOR_META, type ConnectorId } from "@/lib/agenda-connectors";

/**
 * 015 — Las credenciales de un conector externo.
 *
 * Se guardan por su cuenta, no con el botón de la pantalla: primero se validan
 * CONTRA EL PROVEEDOR y solo entonces tocan la base. Unas credenciales que no
 * sirven no llegan a guardarse — el mismo trato que el wizard de WhatsApp.
 *
 * Hacia fuera nunca vuelve un secreto: solo sus últimos 4 y el estado.
 */

type ExternalConnector = Exclude<ConnectorId, "enlace-fijo">;

type Field = {
  name: string;
  label: string;
  placeholder?: string;
  secret?: boolean;
  help?: string;
};

const FIELDS: Record<ExternalConnector, Field[]> = {
  zoom: [
    { name: "accountId", label: "Account ID", placeholder: "abc123..." },
    { name: "clientId", label: "Client ID" },
    { name: "clientSecret", label: "Client Secret", secret: true },
  ],
  google: [
    { name: "clientId", label: "Client ID", placeholder: "…apps.googleusercontent.com" },
    { name: "clientSecret", label: "Client Secret", secret: true },
    {
      name: "refreshToken",
      label: "Refresh token",
      secret: true,
      help: "Se obtiene una sola vez autorizando tu propia app.",
    },
    {
      name: "calendarId",
      label: "Calendario",
      placeholder: "primary",
      help: "Déjalo en «primary» para tu calendario principal.",
    },
  ],
  microsoft: [
    {
      name: "tenantId",
      label: "Tenant ID",
      placeholder: "common",
      help: "Usa «common» para cuentas personales Outlook/Hotmail o el Tenant ID de tu Microsoft 365.",
    },
    { name: "clientId", label: "Application (client) ID" },
    { name: "clientSecret", label: "Client Secret", secret: true },
    {
      name: "refreshToken",
      label: "Refresh token",
      secret: true,
      help: "Con los permisos «offline_access Calendars.ReadWrite».",
    },
    {
      name: "calendarId",
      label: "Calendario",
      placeholder: "primary",
      help: "Déjalo en «primary» para tu calendario principal de Outlook.",
    },
  ],
};

/** Lo que hay que saber ANTES de pegar nada. Son los tropiezos reales. */
const HELP: Record<ExternalConnector, { title: string; items: string[] }> = {
  zoom: {
    title: "Crea una app Server-to-Server OAuth en el Marketplace de Zoom",
    items: [
      "Copia de ahí el Account ID, el Client ID y el Client Secret.",
      "Dale los cuatro permisos: crear, actualizar y borrar reunión, y leer el usuario (meeting:write, meeting:update, meeting:delete y user:read).",
      "El de leer usuario es el que usa el botón «Probar»: sin él la conexión falla aunque las credenciales sean correctas.",
    ],
  },
  google: {
    title: "Crea un proyecto en Google Cloud con la API de Calendar activada",
    items: [
      "Necesitas Client ID, Client Secret y un refresh token con el permiso de eventos de calendario (calendar.events). Si también agregas el permiso calendar, podrás elegir el calendario de cada especialista desde una lista desplegable.",
      "Cada doctor puede conectar aquí su propia cuenta personal de Google o compartir su calendario con la cuenta general de la clínica.",
      "IMPORTANTE: publica tu app OAuth «en producción». Si la dejas en modo prueba, Google revoca el permiso a los 7 días y las citas dejarán de crear su enlace sin previo aviso.",
    ],
  },
  microsoft: {
    title: "Registra una app en Microsoft Entra ID (Azure) con permiso de calendario",
    items: [
      "En «Permisos de API» agrega Microsoft Graph → Delegated → Calendars.ReadWrite y offline_access.",
      "Copia Application (client) ID, el Client Secret (Valor) y obtén el refresh token una sola vez para tu cuenta personal o corporativa.",
      "Las cuentas corporativas de Microsoft 365 generan enlace de Teams automáticamente; en cuentas personales Outlook.com se agenda el evento en tu calendario.",
    ],
  },
};

type Connection = {
  status: "connected" | "error";
  secretLast4: string | null;
  fields: Record<string, string>;
};

export function ConnectorCredentials({
  connector,
  agendaId = null,
  agendaName = null,
  doctorMode = false,
  onChanged,
}: {
  connector: ExternalConnector;
  agendaId?: string | null;
  agendaName?: string | null;
  doctorMode?: boolean;
  onChanged?: () => void;
}) {
  const meta = CONNECTOR_META[connector];
  const fields = FIELDS[connector];
  const help = HELP[connector];

  const [connection, setConnection] = useState<Connection | null>(null);
  const [inherited, setInherited] = useState(false);
  const [oauthAvailable, setOauthAvailable] = useState(false);
  const [returnPath, setReturnPath] = useState("/settings/calendar");
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{
    kind: "ok" | "error";
    text: string;
  } | null>(null);

  const scopeQs = agendaId ? `?agendaId=${encodeURIComponent(agendaId)}` : "";

  useEffect(() => {
    if (typeof window === "undefined") return;
    setReturnPath(window.location.pathname);

    if (connector !== "google") return;
    const params = new URLSearchParams(window.location.search);
    const status = params.get("google_oauth");
    if (!status) return;
    const reason = params.get("reason");
    if (status === "ok") {
      setMessage({
        kind: "ok",
        text: "Google Calendar conectado con 1 clic ✓",
      });
      onChanged?.();
    } else {
      setMessage({
        kind: "error",
        text:
          reason === "cancelled"
            ? "Se canceló la autorización en Google."
            : "No se pudo completar la conexión con Google. Intenta de nuevo.",
      });
    }
    params.delete("google_oauth");
    params.delete("reason");
    const nextQs = params.toString();
    const nextUrl = `${window.location.pathname}${nextQs ? `?${nextQs}` : ""}${window.location.hash}`;
    window.history.replaceState(null, "", nextUrl);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connector]);

  useEffect(() => {
    setConnection(null);
    setInherited(false);
    setOauthAvailable(false);
    setValues({});
    void (async () => {
      const res = await fetch(`/api/settings/${connector}${scopeQs}`).catch(() => null);
      if (!res?.ok) return;
      const data = (await res.json()) as {
        connection: Connection | null;
        inherited?: boolean;
        oauthAvailable?: boolean;
      };
      setConnection(data.connection);
      setInherited(Boolean(data.inherited));
      setOauthAvailable(Boolean(data.oauthAvailable));
      if (data.connection) setValues({ ...data.connection.fields });
    })();
  }, [connector, scopeQs]);

  async function submit(mode: "test" | "save") {
    setBusy(true);
    setMessage(null);
    const url =
      mode === "test"
        ? `/api/settings/${connector}/test`
        : `/api/settings/${connector}`;
    const payload = agendaId ? { ...values, agendaId } : values;
    const res = await fetch(url, {
      method: mode === "test" ? "POST" : "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    }).catch(() => null);
    setBusy(false);

    if (!res?.ok) {
      const data = (await res?.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      setMessage({
        kind: "error",
        text:
          data?.error?.message ??
          `No se pudo conectar con ${meta.label}. Revisa las credenciales.`,
      });
      return;
    }
    if (mode === "test") {
      setMessage({ kind: "ok", text: "Conexión correcta" });
      return;
    }
    const data = (await res.json()) as { connection: Connection };
    setConnection(data.connection);
    setInherited(false);
    setMessage({ kind: "ok", text: `${meta.label} conectado` });
    onChanged?.();
  }

  async function disconnect() {
    setBusy(true);
    await fetch(`/api/settings/${connector}${scopeQs}`, { method: "DELETE" }).catch(
      () => null
    );
    setBusy(false);
    setConnection(null);
    setValues({});
    setMessage(null);
    onChanged?.();
  }

  const cardTitle = doctorMode
    ? `Tu cuenta de ${meta.label}`
    : agendaName
      ? `Conectar ${meta.label} — ${agendaName}`
      : `Conectar ${meta.label}`;

  const showOneClick = connector === "google" && oauthAvailable;
  const oauthStartHref = `/api/settings/google/oauth/start?${
    agendaId ? `agendaId=${encodeURIComponent(agendaId)}&` : ""
  }returnTo=${encodeURIComponent(returnPath)}`;

  return (
    <Card>
      <CardHeader>
        <CardTitle>{cardTitle}</CardTitle>
        <CardDescription>
          {showOneClick
            ? "Autoriza tu cuenta de Google en un solo clic para sincronizar tus citas y enlaces de Meet."
            : `${help.title}.`}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {inherited && !connection && (
          <p className="rounded-sm border border-border-strong bg-muted/50 px-3 py-2 text-xs text-text-2">
            Actualmente estás usando la cuenta general de la clínica. Si prefieres usar tu cuenta
            personal de {meta.label}, conéctala aquí abajo.
          </p>
        )}

        {connection?.status === "error" && (
          <p className="rounded-sm border border-danger-soft bg-danger-tint px-3 py-2 text-sm text-danger-text">
            {meta.label} rechazó las últimas credenciales. Las citas se siguen
            agendando, pero sin enlace hasta que vuelvas a conectar.
          </p>
        )}

        {showOneClick ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-3 rounded-md border bg-muted/30 p-3.5">
              <a
                href={oauthStartHref}
                className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground shadow-sm transition-colors hover:bg-primary/90"
              >
                {connection
                  ? "Cambiar / Reconectar cuenta de Google"
                  : "Conectar con Google Calendar (1 clic)"}
              </a>
              {connection && (
                <>
                  <span className="text-xs font-medium text-success-text">
                    Conectado ({connection.fields.calendarId || "primary"})
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => submit("test")}
                    disabled={busy}
                  >
                    Probar
                  </Button>
                  <button
                    type="button"
                    onClick={disconnect}
                    disabled={busy}
                    className="text-xs text-text-3 hover:text-foreground"
                  >
                    Desconectar
                  </button>
                </>
              )}
              {message && (
                <span
                  className={
                    message.kind === "ok"
                      ? "w-full text-sm text-brand-text"
                      : "w-full text-sm text-destructive"
                  }
                >
                  {message.text}
                </span>
              )}
            </div>

            <details className="rounded-md border px-3 py-2">
              <summary className="cursor-pointer select-none text-xs font-medium text-text-2">
                Configuración manual avanzada (pegar credenciales)
              </summary>
              <div className="mt-3 space-y-4">
                <ul className="list-disc space-y-1 pl-5 text-xs text-text-2">
                  {help.items.map((item, i) => (
                    <li key={i}>{item}</li>
                  ))}
                </ul>

                <div className="space-y-3">
                  {fields.map((f) => (
                    <div key={f.name} className="space-y-1.5">
                      <Label htmlFor={`${connector}-${f.name}`}>{f.label}</Label>
                      <Input
                        id={`${connector}-${f.name}`}
                        type={f.secret ? "password" : "text"}
                        value={values[f.name] ?? ""}
                        placeholder={
                          f.secret && connection?.secretLast4
                            ? `•••• ${connection.secretLast4}`
                            : f.placeholder
                        }
                        onChange={(e) =>
                          setValues((v) => ({ ...v, [f.name]: e.target.value }))
                        }
                      />
                      {f.help && <p className="text-xs text-text-3">{f.help}</p>}
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <Button variant="outline" onClick={() => submit("test")} disabled={busy}>
                    Probar
                  </Button>
                  <Button onClick={() => submit("save")} disabled={busy}>
                    {connection ? "Actualizar" : "Conectar"}
                  </Button>
                </div>
              </div>
            </details>
          </div>
        ) : (
          <>
            <ul className="list-disc space-y-1 pl-5 text-xs text-text-2">
              {help.items.map((item, i) => (
                <li key={i}>{item}</li>
              ))}
            </ul>

            <div className="space-y-3">
              {fields.map((f) => (
                <div key={f.name} className="space-y-1.5">
                  <Label htmlFor={`${connector}-${f.name}`}>{f.label}</Label>
                  <Input
                    id={`${connector}-${f.name}`}
                    type={f.secret ? "password" : "text"}
                    value={values[f.name] ?? ""}
                    placeholder={
                      f.secret && connection?.secretLast4
                        ? `•••• ${connection.secretLast4}`
                        : f.placeholder
                    }
                    onChange={(e) =>
                      setValues((v) => ({ ...v, [f.name]: e.target.value }))
                    }
                  />
                  {f.help && <p className="text-xs text-text-3">{f.help}</p>}
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Button variant="outline" onClick={() => submit("test")} disabled={busy}>
                Probar
              </Button>
              <Button onClick={() => submit("save")} disabled={busy}>
                {connection ? "Actualizar" : "Conectar"}
              </Button>
              {connection && (
                <button
                  type="button"
                  onClick={disconnect}
                  disabled={busy}
                  className="text-sm text-text-3 hover:text-foreground"
                >
                  Desconectar
                </button>
              )}
              {message && (
                <span
                  className={
                    message.kind === "ok"
                      ? "text-sm text-brand-text"
                      : "text-sm text-destructive"
                  }
                >
                  {message.text}
                </span>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
