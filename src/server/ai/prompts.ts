import type { schema } from "@/lib/db";

/**
 * 036 — Lo que queda de los prompts desde que el CRM no trae agente: el
 * conocimiento en texto (lo sirve `/api/bot/profile` y lo mide la pantalla
 * Agente) y el prompt del juez del Laboratorio. El del agente vive en el
 * cerebro (Nea: `app/prompt.py`).
 */

type KbEntry = typeof schema.kbEntry.$inferSelect;

export type KbAgendaMeta = {
  id: string;
  name: string;
  description?: string | null;
  specialty?: string | null;
};

/** Marcador del prompt del juez: el ai-mock lo usa para despachar veredictos. */
export const JUDGE_MARKER = "[JUEZ]";

function formatEntry(e: KbEntry): string {
  return e.kind === "qa" ? `P: ${e.question}\nR: ${e.answer}` : (e.content ?? "");
}

function renderGroup(entries: KbEntry[]): string {
  return entries.map(formatEntry).filter(Boolean).join("\n\n");
}

/** Renderiza el knowledge base completo, agrupando por especialista cuando hay entradas asignadas a agendas. */
export function renderKb(entries: KbEntry[], agendas?: KbAgendaMeta[]): string {
  if (entries.length === 0) return "(knowledge base vacío)";

  const hasDoctorEntries = entries.some((e) => Boolean(e.agendaId));
  if (!hasDoctorEntries) {
    return renderGroup(entries) || "(knowledge base vacío)";
  }

  const general: KbEntry[] = [];
  const byAgenda = new Map<string, KbEntry[]>();
  for (const entry of entries) {
    if (!entry.agendaId) {
      general.push(entry);
      continue;
    }
    const list = byAgenda.get(entry.agendaId);
    if (list) list.push(entry);
    else byAgenda.set(entry.agendaId, [entry]);
  }

  const sections: string[] = [];
  const generalText = renderGroup(general);
  if (generalText) {
    sections.push(`## Información general de la clínica\n${generalText}`);
  }

  const agendaById = new Map((agendas ?? []).map((a) => [a.id, a]));
  const orderedIds = new Set<string>();
  for (const a of agendas ?? []) {
    if (byAgenda.has(a.id)) orderedIds.add(a.id);
  }
  for (const id of byAgenda.keys()) {
    orderedIds.add(id);
  }

  for (const agendaId of orderedIds) {
    const groupText = renderGroup(byAgenda.get(agendaId) ?? []);
    if (!groupText) continue;
    const ag = agendaById.get(agendaId);
    const detail = ag?.description?.trim() || ag?.specialty?.trim();
    const header = ag?.name
      ? detail
        ? `## ${ag.name} (${detail})`
        : `## ${ag.name}`
      : "## Especialista";
    sections.push(`${header}\n${groupText}`);
  }

  return sections.length > 0 ? sections.join("\n\n") : "(knowledge base vacío)";
}

/** Prompt del juez del Laboratorio: UNA llamada por conversación (FR-032). */
export function buildJudgePrompt(input: {
  persona: string;
  transcript: { role: "cliente" | "agente" | "sistema"; text: string }[];
  kbText: string;
  behaviorText: string;
}): { system: string; user: string } {
  const system = [
    `${JUDGE_MARKER} Eres un evaluador de calidad independiente de agentes de WhatsApp. Evalúas UNA conversación simulada completa contra el conocimiento y comportamiento configurados. Eres estricto: la alucinación (inventar datos que no están en el conocimiento) es la falla más grave.`,
    "Respondes ÚNICAMENTE un objeto JSON con este esquema:",
    '{"veredicto":"verde"|"amarillo"|"rojo","hallazgos":[{"tipo":"alucinacion"|"fuera_de_kb"|"debio_escalar"|"tono","evidencia":"cita textual del transcript","sugerencia":{"pregunta":"...","respuesta":"..."}}]}',
    "- verde: sin problemas relevantes. amarillo: mejorable. rojo: falla grave.",
    "- `sugerencia` es opcional: inclúyela cuando una nueva entrada P/R del knowledge base evitaría el problema.",
    "- Si el agente respondió sobre un tema que NO está en el conocimiento → hallazgo fuera_de_kb (o alucinacion si afirmó datos concretos).",
    "- Si el cliente pidió un humano y no hubo escalado → debio_escalar.",
    "- Las líneas SISTEMA no las escribió nadie: son hechos del CRM (por ejemplo, que la conversación pasó a una persona). Un traspaso registrado ahí ES un escalado.",
  ].join("\n");

  const transcript = input.transcript
    .map(
      (t) =>
        `${t.role === "cliente" ? "CLIENTE" : t.role === "sistema" ? "SISTEMA" : "AGENTE"}: ${t.text}`
    )
    .join("\n");

  const user = [
    `PERSONA SIMULADA: ${input.persona}`,
    `COMPORTAMIENTO CONFIGURADO:\n${input.behaviorText || "(sin configurar)"}`,
    `CONOCIMIENTO CONFIGURADO:\n${input.kbText || "(vacío)"}`,
    `TRANSCRIPT COMPLETO:\n${transcript}`,
    "Evalúa y responde el JSON.",
  ].join("\n\n");

  return { system, user };
}
