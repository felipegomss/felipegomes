// Tipos e rótulos das candidaturas, usados pelas telas (client) e pelo servidor.
// Sem import do banco aqui: este arquivo entra no bundle do navegador.

export const APPLICATION_STATUSES = ["to_apply", "applied", "in_process", "offer", "rejected", "withdrawn", "dismissed"] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

export const APPLY_METHODS = ["email", "form"] as const;
export type ApplyMethod = (typeof APPLY_METHODS)[number];

export const EVENT_KINDS = ["applied", "reply", "stage", "interview", "offer", "rejected", "note"] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

export const STATUS_LABELS: Record<ApplicationStatus, string> = {
  to_apply: "A aplicar",
  applied: "Enviada",
  in_process: "Em processo",
  offer: "Proposta",
  rejected: "Recusada",
  withdrawn: "Desisti",
  dismissed: "Dispensada",
};

export const EVENT_LABELS: Record<EventKind, string> = {
  applied: "Candidatura enviada",
  reply: "Retorno da empresa",
  stage: "Nova etapa",
  interview: "Entrevista",
  offer: "Proposta",
  rejected: "Recusa",
  note: "Anotação",
};

/** Status que contam como "ainda vivo" (aparecem em Em andamento). */
export const ACTIVE_STATUSES: readonly ApplicationStatus[] = ["applied", "in_process", "offer"];
/** Status encerrados. */
export const CLOSED_STATUSES: readonly ApplicationStatus[] = ["rejected", "withdrawn", "dismissed"];

/** Ajustes do CV por vaga. Os bullets são escolhidos entre os que já existem no site (h1…hN de cada experiência). */
export type CvVariant = {
  /** Linha abaixo do nome, ex.: "Senior Front-end Engineer · React, Next.js, TypeScript". */
  subtitle?: string;
  /** Resumo de 2-3 linhas no topo. */
  summary?: string;
  /** Por experiência (automind, branddi, eisa, parallel): números dos bullets, na ordem. Experiência ausente = todos. Lista vazia = some do CV. */
  bullets?: Record<string, number[]>;
  /** Por categoria de skills (mesmas chaves do site): lista na ordem desejada. */
  skills?: Record<string, string[]>;
};

export type ApplicationEventDTO = {
  id: string;
  at: string;
  kind: EventKind;
  stage: string | null;
  contact: string | null;
  body: string | null;
  via: string | null;
};

export type ApplicationDTO = {
  id: string;
  jobId: string | null;
  company: string;
  role: string;
  jobUrl: string | null;
  applyMethod: ApplyMethod;
  applyTo: string | null;
  location: string | null;
  salary: string | null;
  status: ApplicationStatus;
  stage: string | null;
  deadline: string | null;
  cvVariant: CvVariant | null;
  cvLocale: "pt-BR" | "en";
  emailSubject: string | null;
  emailBody: string | null;
  appliedAt: string | null;
  sentEmailId: string | null;
  contactName: string | null;
  contactEmail: string | null;
  notes: string | null;
  via: string | null;
  createdAt: string;
  updatedAt: string;
  events?: ApplicationEventDTO[];
};

/** Abas da tela: o que ele precisa fazer, o que está andando e o histórico. */
export type ApplicationTab = "forms" | "email" | "active" | "closed";

export function tabOf(a: Pick<ApplicationDTO, "status" | "applyMethod">): ApplicationTab {
  if (a.status === "to_apply") return a.applyMethod === "email" ? "email" : "forms";
  if ((CLOSED_STATUSES as readonly string[]).includes(a.status)) return "closed";
  return "active";
}

/** Dias até o prazo (negativo = passou). */
export function daysUntil(deadline: string | null, today: string): number | null {
  if (!deadline) return null;
  const a = Date.parse(`${deadline}T12:00:00Z`);
  const b = Date.parse(`${today}T12:00:00Z`);
  return Math.round((a - b) / 86_400_000);
}
