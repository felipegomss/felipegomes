// Candidaturas: registro, andamento do processo seletivo e checagem de
// duplicadas. Compartilhado pelas rotas do app e pelo MCP.
import { and, asc, desc, eq, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import {
  applicationEvents,
  applications,
  db,
  jobPosts,
  type ApplicationEventRow,
  type ApplicationRow,
} from "@/lib/db/client";
import {
  APPLICATION_STATUSES,
  APPLY_METHODS,
  EVENT_KINDS,
  type ApplicationDTO,
  type ApplicationEventDTO,
  type ApplicationStatus,
  type ApplyMethod,
  type CvVariant,
  type EventKind,
} from "./model";

export type AppResult<T> = { ok: true; value: T } | { ok: false; status: 400 | 404 | 409; error: string };
const fail = (status: 400 | 404 | 409, error: string) => ({ ok: false as const, status, error });

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** URL sem query, âncora e barra final, host em minúsculas: a mesma vaga achada em dois lugares bate. */
export function normalizeUrl(raw: string | null | undefined): string | null {
  if (!raw?.trim()) return null;
  try {
    const u = new URL(raw.trim());
    return `${u.protocol}//${u.host.toLowerCase()}${u.pathname.replace(/\/+$/, "")}`;
  } catch {
    return raw.trim();
  }
}
const WEBMAIL = new Set(["gmail.com", "googlemail.com", "hotmail.com", "outlook.com", "live.com", "yahoo.com", "yahoo.com.br", "icloud.com", "protonmail.com", "proton.me", "uol.com.br", "bol.com.br", "sapo.pt"]);
const normalizeEmail = (e: string | null | undefined) => (e?.trim() ? e.trim().toLowerCase() : null);
/** Destino da candidatura: email em minúsculas, link normalizado. */
const normalizeTarget = (method: ApplyMethod, v: string | null | undefined) =>
  method === "email" ? normalizeEmail(v) : normalizeUrl(v);

export function toEventDTO(r: ApplicationEventRow): ApplicationEventDTO {
  return {
    id: r.id,
    at: r.at.toISOString(),
    kind: (EVENT_KINDS as readonly string[]).includes(r.kind) ? (r.kind as EventKind) : "note",
    stage: r.stage,
    contact: r.contact,
    body: r.body,
    via: r.via,
  };
}

export function toApplicationDTO(r: ApplicationRow, events?: ApplicationEventRow[]): ApplicationDTO {
  return {
    id: r.id,
    jobId: r.jobId,
    company: r.company,
    role: r.role,
    jobUrl: r.jobUrl,
    applyMethod: r.applyMethod === "email" ? "email" : "form",
    applyTo: r.applyTo,
    location: r.location,
    salary: r.salary,
    status: (APPLICATION_STATUSES as readonly string[]).includes(r.status) ? (r.status as ApplicationStatus) : "to_apply",
    stage: r.stage,
    deadline: r.deadline,
    cvVariant: (r.cvVariant as CvVariant | null) ?? null,
    cvLocale: r.cvLocale === "en" ? "en" : "pt-BR",
    emailSubject: r.emailSubject,
    emailBody: r.emailBody,
    appliedAt: r.appliedAt?.toISOString() ?? null,
    sentEmailId: r.sentEmailId,
    contactName: r.contactName,
    contactEmail: r.contactEmail,
    notes: r.notes,
    via: r.via,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    ...(events ? { events: events.map(toEventDTO) } : {}),
  };
}

// ── Leitura ─────────────────────────────────────────────────────────────────

export type ApplicationFilters = {
  status?: string | string[] | null;
  method?: string | null;
  q?: string | null;
  limit?: number;
};

export async function listApplications(f: ApplicationFilters = {}): Promise<ApplicationDTO[]> {
  const conditions: SQL[] = [];
  const statuses = (Array.isArray(f.status) ? f.status : f.status ? [f.status] : []).filter((s) =>
    (APPLICATION_STATUSES as readonly string[]).includes(s),
  );
  if (statuses.length) conditions.push(inArray(applications.status, statuses));
  if (f.method && (APPLY_METHODS as readonly string[]).includes(f.method)) conditions.push(eq(applications.applyMethod, f.method));
  if (f.q) {
    const like = `%${f.q}%`;
    const search = or(ilike(applications.company, like), ilike(applications.role, like), ilike(applications.notes, like));
    if (search) conditions.push(search);
  }
  const rows = await db
    .select()
    .from(applications)
    .where(conditions.length ? and(...conditions) : undefined)
    // Prazo mais próximo primeiro; sem prazo, as mexidas por último no topo.
    .orderBy(sql`${applications.deadline} ASC NULLS LAST`, desc(applications.updatedAt))
    .limit(Math.min(Math.max(f.limit ?? 200, 1), 500));
  return rows.map((r) => toApplicationDTO(r));
}

export async function getApplication(id: string): Promise<ApplicationDTO | null> {
  if (!UUID_RE.test(id)) return null;
  const [row] = await db.select().from(applications).where(eq(applications.id, id)).limit(1);
  if (!row) return null;
  const events = await db
    .select()
    .from(applicationEvents)
    .where(eq(applicationEvents.applicationId, id))
    .orderBy(asc(applicationEvents.at), asc(applicationEvents.createdAt));
  return toApplicationDTO(row, events);
}

export async function applicationCounts(): Promise<Record<ApplicationStatus, number> & { formsToApply: number; emailsToApply: number }> {
  const rows = await db
    .select({ status: applications.status, method: applications.applyMethod, count: sql<number>`count(*)::int` })
    .from(applications)
    .groupBy(applications.status, applications.applyMethod);
  const out = Object.fromEntries(APPLICATION_STATUSES.map((s) => [s, 0])) as Record<ApplicationStatus, number>;
  let formsToApply = 0;
  let emailsToApply = 0;
  for (const r of rows) {
    if (r.status in out) out[r.status as ApplicationStatus] += r.count;
    if (r.status === "to_apply") {
      if (r.method === "email") emailsToApply += r.count;
      else formsToApply += r.count;
    }
  }
  return { ...out, formsToApply, emailsToApply };
}

// ── Duplicadas ──────────────────────────────────────────────────────────────

export type DuplicateHit = { where: "candidatura" | "vaga_contatada"; id: string; company: string | null; role: string | null; status: string; match: string };

/**
 * Procura candidaturas já registradas (e vagas coletadas já contatadas) com o
 * mesmo link, o mesmo email de destino ou a mesma empresa.
 */
export async function findDuplicates(input: { urls?: string[]; emails?: string[]; companies?: string[] }): Promise<DuplicateHit[]> {
  const urls = [...new Set((input.urls ?? []).map(normalizeUrl).filter((u): u is string => !!u))];
  const emails = [...new Set((input.emails ?? []).map(normalizeEmail).filter((e): e is string => !!e))];
  const companies = [...new Set((input.companies ?? []).map((c) => c.trim()).filter(Boolean))];
  const hits: DuplicateHit[] = [];

  const appConds: SQL[] = [];
  if (urls.length) appConds.push(inArray(applications.jobUrl, urls), inArray(applications.applyTo, urls));
  if (emails.length) {
    appConds.push(inArray(sql`lower(${applications.applyTo})`, emails), inArray(sql`lower(${applications.contactEmail})`, emails));
    // Mesmo domínio de email (ex.: outra vaga da mesma empresa). Webmail não conta.
    const domains = [...new Set(emails.map((e) => e.split("@")[1]))].filter((d) => !WEBMAIL.has(d));
    for (const d of domains) appConds.push(ilike(applications.applyTo, `%@${d}`));
  }
  for (const c of companies) appConds.push(ilike(applications.company, c));
  if (appConds.length) {
    const rows = await db.select().from(applications).where(or(...appConds)).limit(50);
    for (const r of rows) {
      const target = r.applyTo?.toLowerCase() ?? "";
      const match =
        (r.jobUrl && urls.includes(r.jobUrl) && "link") ||
        (r.applyTo && (urls.includes(r.applyTo) || emails.includes(target)) && "destino") ||
        (emails.some((e) => !WEBMAIL.has(e.split("@")[1]) && target.endsWith(`@${e.split("@")[1]}`)) && "domínio do email") ||
        "empresa";
      hits.push({ where: "candidatura", id: r.id, company: r.company, role: r.role, status: r.status, match });
    }
  }

  const jobConds: SQL[] = [];
  if (urls.length) jobConds.push(inArray(jobPosts.url, urls));
  for (const e of emails) jobConds.push(sql`${e} = ANY(${jobPosts.contactEmails})`);
  if (jobConds.length) {
    const rows = await db
      .select()
      .from(jobPosts)
      .where(and(eq(jobPosts.status, "contacted"), or(...jobConds)))
      .limit(50);
    for (const r of rows) hits.push({ where: "vaga_contatada", id: r.id, company: r.company, role: r.title, status: r.status, match: "vaga já contatada" });
  }
  return hits;
}

// ── Escrita ─────────────────────────────────────────────────────────────────

export type ApplicationInput = {
  jobId?: unknown;
  company?: unknown;
  role?: unknown;
  jobUrl?: unknown;
  applyMethod?: unknown;
  applyTo?: unknown;
  location?: unknown;
  salary?: unknown;
  status?: unknown;
  stage?: unknown;
  deadline?: unknown;
  cvVariant?: unknown;
  cvLocale?: unknown;
  emailSubject?: unknown;
  emailBody?: unknown;
  contactName?: unknown;
  contactEmail?: unknown;
  notes?: unknown;
  via?: unknown;
};

const str = (v: unknown) => (typeof v === "string" ? (v.trim() === "" ? null : v.trim()) : undefined);

function parseFields(input: ApplicationInput): AppResult<Partial<typeof applications.$inferInsert>> {
  const out: Partial<typeof applications.$inferInsert> = {};
  const company = str(input.company);
  const role = str(input.role);
  if (company !== undefined) {
    if (!company) return fail(400, "Empresa é obrigatória.");
    out.company = company;
  }
  if (role !== undefined) {
    if (!role) return fail(400, "Vaga é obrigatória.");
    out.role = role;
  }
  if (input.jobId !== undefined) {
    if (input.jobId !== null && (typeof input.jobId !== "string" || !UUID_RE.test(input.jobId))) return fail(400, "jobId inválido.");
    out.jobId = (input.jobId as string | null) ?? null;
  }
  if (input.applyMethod !== undefined) {
    if (!(APPLY_METHODS as readonly unknown[]).includes(input.applyMethod)) return fail(400, "Forma de aplicar inválida (email ou form).");
    out.applyMethod = input.applyMethod as ApplyMethod;
  }
  if (input.status !== undefined) {
    if (!(APPLICATION_STATUSES as readonly unknown[]).includes(input.status)) return fail(400, "Status inválido.");
    out.status = input.status as ApplicationStatus;
  }
  const deadline = str(input.deadline);
  if (deadline !== undefined) {
    if (deadline && !DAY_RE.test(deadline)) return fail(400, "Prazo deve ser AAAA-MM-DD.");
    out.deadline = deadline;
  }
  const contactEmail = str(input.contactEmail);
  if (contactEmail !== undefined) {
    if (contactEmail && !EMAIL_RE.test(contactEmail)) return fail(400, "Email de contato inválido.");
    out.contactEmail = contactEmail;
  }
  if (input.cvLocale !== undefined) out.cvLocale = input.cvLocale === "en" ? "en" : "pt-BR";
  if (input.cvVariant !== undefined) {
    if (input.cvVariant !== null && (typeof input.cvVariant !== "object" || Array.isArray(input.cvVariant))) return fail(400, "cvVariant deve ser um objeto.");
    out.cvVariant = input.cvVariant;
  }
  const jobUrl = str(input.jobUrl);
  if (jobUrl !== undefined) out.jobUrl = normalizeUrl(jobUrl);
  for (const key of ["applyTo", "location", "salary", "stage", "emailSubject", "emailBody", "contactName", "notes", "via"] as const) {
    const v = str(input[key]);
    if (v !== undefined) out[key] = v;
  }
  return { ok: true, value: out };
}

/**
 * Registra uma candidatura. Recusa (409) se já existir uma com o mesmo link
 * ou o mesmo destino, a não ser que `allowDuplicate` seja true.
 */
export async function createApplication(input: ApplicationInput, opts: { allowDuplicate?: boolean } = {}): Promise<AppResult<ApplicationDTO>> {
  const parsed = parseFields(input);
  if (!parsed.ok) return parsed;
  const v = parsed.value;
  if (!v.company || !v.role) return fail(400, "Empresa e vaga são obrigatórias.");
  const method = (v.applyMethod ?? "form") as ApplyMethod;
  if (method === "email" && v.applyTo && !EMAIL_RE.test(v.applyTo)) return fail(400, "Para candidatura por email, applyTo deve ser um email.");
  v.applyTo = normalizeTarget(method, v.applyTo) ?? null;

  if (!opts.allowDuplicate) {
    const dup = await findDuplicates({
      urls: [v.jobUrl, method === "form" ? v.applyTo : null].filter((u): u is string => !!u),
      emails: method === "email" && v.applyTo ? [v.applyTo] : [],
    });
    const exact = dup.find((d) => d.match === "link" || d.match === "destino" || d.match === "vaga já contatada");
    if (exact) return fail(409, `Já existe: ${exact.company ?? ""} · ${exact.role ?? ""} (${exact.where}, ${exact.status}, ${exact.match}).`);
  }

  const alreadyApplied = v.status && v.status !== "to_apply" && v.status !== "dismissed";
  const [row] = await db
    .insert(applications)
    .values({ ...v, company: v.company, role: v.role, applyMethod: method, appliedAt: alreadyApplied ? new Date() : null })
    .returning();
  if (alreadyApplied) await db.insert(applicationEvents).values({ applicationId: row.id, kind: "applied", body: "Registrada já enviada.", via: v.via ?? null });
  return { ok: true, value: toApplicationDTO(row) };
}

export async function updateApplication(id: string, input: ApplicationInput): Promise<AppResult<ApplicationDTO>> {
  if (!UUID_RE.test(id)) return fail(404, "Candidatura não encontrada.");
  const parsed = parseFields(input);
  if (!parsed.ok) return parsed;
  const v = parsed.value;
  if (Object.keys(v).length === 0) return fail(400, "Nada a atualizar.");

  const [current] = await db.select().from(applications).where(eq(applications.id, id)).limit(1);
  if (!current) return fail(404, "Candidatura não encontrada.");
  if (v.applyTo !== undefined) v.applyTo = normalizeTarget((v.applyMethod ?? current.applyMethod) as ApplyMethod, v.applyTo);

  const set: Partial<typeof applications.$inferInsert> & { updatedAt: Date } = { ...v, updatedAt: new Date() };
  // Primeira vez que sai de "a aplicar": guarda a data e registra na linha do tempo.
  const becameApplied = v.status && v.status !== "to_apply" && v.status !== "dismissed" && current.status === "to_apply" && !current.appliedAt;
  if (becameApplied) set.appliedAt = new Date();

  const [row] = await db.update(applications).set(set).where(eq(applications.id, id)).returning();
  if (becameApplied) {
    await db.insert(applicationEvents).values({
      applicationId: id,
      kind: "applied",
      body: current.applyMethod === "email" ? "Enviada por email." : "Formulário preenchido.",
      via: v.via ?? null,
    });
    if (current.jobId) await db.update(jobPosts).set({ status: "contacted", contactedAt: sql`COALESCE(${jobPosts.contactedAt}, NOW())` }).where(eq(jobPosts.id, current.jobId));
  }
  return { ok: true, value: toApplicationDTO(row) };
}

export async function deleteApplication(id: string): Promise<AppResult<{ id: string }>> {
  if (!UUID_RE.test(id)) return fail(404, "Candidatura não encontrada.");
  const deleted = await db.delete(applications).where(eq(applications.id, id)).returning({ id: applications.id });
  return deleted.length ? { ok: true, value: deleted[0] } : fail(404, "Candidatura não encontrada.");
}

/** Marca como enviada por email (chamado depois do envio). */
export async function markApplicationSent(id: string, emailId: string, via?: string | null): Promise<AppResult<ApplicationDTO>> {
  const r = await updateApplication(id, { status: "applied", via: via ?? undefined });
  if (!r.ok) return r;
  await db.update(applications).set({ sentEmailId: emailId }).where(eq(applications.id, id));
  return { ok: true, value: { ...r.value, sentEmailId: emailId } };
}

export type EventInput = { at?: unknown; kind?: unknown; stage?: unknown; contact?: unknown; body?: unknown; via?: unknown; status?: unknown };

/**
 * Anota um acontecimento do processo seletivo. Se vier `stage`, vira a etapa
 * atual; se vier `status` (ou o tipo implicar um), atualiza a candidatura.
 */
export async function addApplicationEvent(id: string, input: EventInput): Promise<AppResult<ApplicationDTO>> {
  if (!UUID_RE.test(id)) return fail(404, "Candidatura não encontrada.");
  const kind = (input.kind ?? "note") as EventKind;
  if (!(EVENT_KINDS as readonly string[]).includes(kind)) return fail(400, "Tipo de evento inválido.");
  const atStr = str(input.at);
  let at: Date | undefined;
  if (atStr) {
    at = new Date(DAY_RE.test(atStr) ? `${atStr}T12:00:00-03:00` : atStr);
    if (Number.isNaN(at.getTime())) return fail(400, "Data inválida.");
  }
  const stage = str(input.stage) ?? null;
  const body = str(input.body) ?? null;
  const contact = str(input.contact) ?? null;
  if (!stage && !body) return fail(400, "Escreva o que aconteceu (texto ou etapa).");

  const [current] = await db.select().from(applications).where(eq(applications.id, id)).limit(1);
  if (!current) return fail(404, "Candidatura não encontrada.");

  await db.insert(applicationEvents).values({ applicationId: id, kind, at, stage, contact, body, via: str(input.via) ?? null });

  const implied: Partial<Record<EventKind, ApplicationStatus>> = { reply: "in_process", stage: "in_process", interview: "in_process", offer: "offer", rejected: "rejected" };
  const status =
    (APPLICATION_STATUSES as readonly unknown[]).includes(input.status) ? (input.status as ApplicationStatus) : implied[kind];
  const patch: ApplicationInput = {};
  if (stage) patch.stage = stage;
  // Não "rebaixa" uma candidatura encerrada por causa de uma anotação.
  if (status && status !== current.status && !(kind === "note" && current.status !== "to_apply")) patch.status = status;
  if (Object.keys(patch).length) {
    const r = await updateApplication(id, { ...patch, via: input.via });
    if (!r.ok) return r;
  } else {
    await db.update(applications).set({ updatedAt: new Date() }).where(eq(applications.id, id));
  }
  const full = await getApplication(id);
  return full ? { ok: true, value: full } : fail(404, "Candidatura não encontrada.");
}

export async function deleteApplicationEvent(appId: string, eventId: string): Promise<AppResult<{ id: string }>> {
  if (!UUID_RE.test(appId) || !UUID_RE.test(eventId)) return fail(404, "Evento não encontrado.");
  const deleted = await db
    .delete(applicationEvents)
    .where(and(eq(applicationEvents.id, eventId), eq(applicationEvents.applicationId, appId)))
    .returning({ id: applicationEvents.id });
  return deleted.length ? { ok: true, value: deleted[0] } : fail(404, "Evento não encontrado.");
}
