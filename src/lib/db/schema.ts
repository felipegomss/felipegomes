import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

export const jobPosts = pgTable(
  "job_posts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    url: text("url").notNull().unique(),
    source: text("source").notNull(),
    type: text("type").notNull(),
    title: text("title"),
    body: text("body").notNull(),
    company: text("company"),
    location: text("location"),
    authorName: text("author_name"),
    authorUrl: text("author_url"),
    postedAt: timestamp("posted_at", { withTimezone: true }),
    scrapedAt: timestamp("scraped_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    status: text("status").notNull().default("new"),
    starred: boolean("starred").notNull().default(false),
    contactedAt: timestamp("contacted_at", { withTimezone: true }),
    matchedKeywords: text("matched_keywords").array(),
    contactEmails: text("contact_emails").array(),
    contactWhatsapps: text("contact_whatsapps").array(),
    raw: jsonb("raw"),
  },
  (table) => [
    index("job_posts_status_posted_at_idx").on(table.status, table.postedAt.desc()),
    index("job_posts_scraped_at_idx").on(table.scrapedAt.desc()),
    index("job_posts_source_idx").on(table.source),
  ],
);

export type JobPost = typeof jobPosts.$inferSelect;
export type NewJobPost = typeof jobPosts.$inferInsert;

export const JOB_STATUSES = ["new", "contacted", "dismissed"] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const JOB_TYPES = ["post", "job"] as const;
export type JobType = (typeof JOB_TYPES)[number];

// Contadores agregados do site. Uma linha por métrica, incrementada de forma
// atômica — o detalhamento (páginas, origem, país) fica no Umami.
export const siteCounters = pgTable("site_counters", {
  key: text("key").primaryKey(),
  value: bigint("value", { mode: "number" }).notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .default(sql`now()`),
});

export const PAGE_VIEWS_COUNTER = "page_views";

export const JOB_SOURCES = [
  "github-frontendbr",
  "github-backendbr",
  "github-react-brasil",
  "remoteok",
  "hn-hiring",
  "vagas-com-br",
  "coodesh",
] as const;
export type JobSource = (typeof JOB_SOURCES)[number];

// ── Pets ─────────────────────────────────────────────────────────────────────
// Um perfil por animal (identificado por slug) e um log genérico de eventos de
// manejo. Novos animais entram por migration (sem tela de cadastro). O payload específico de cada tipo vai em `data` (jsonb) — ver
// `src/lib/pets/types.ts` para o formato de cada um.
export const pets = pgTable("pets", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  species: text("species"),
  morph: text("morph"),
  sex: text("sex"),
  hatchDate: date("hatch_date"),
  acquiredDate: date("acquired_date"),
  feedIntervalDays: integer("feed_interval_days").notNull().default(10),
  waterIntervalDays: integer("water_interval_days").notNull().default(15),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .default(sql`now()`),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .default(sql`now()`),
});

export type Pet = typeof pets.$inferSelect;
export type NewPet = typeof pets.$inferInsert;

export const petLogs = pgTable(
  "pet_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    petId: uuid("pet_id")
      .notNull()
      .references(() => pets.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    data: jsonb("data").notNull().default(sql`'{}'::jsonb`),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [
    index("pet_logs_pet_occurred_idx").on(table.petId, table.occurredAt.desc()),
    index("pet_logs_pet_type_occurred_idx").on(
      table.petId,
      table.type,
      table.occurredAt.desc(),
    ),
  ],
);

export type PetLog = typeof petLogs.$inferSelect;
export type NewPetLog = typeof petLogs.$inferInsert;

// ── Passkeys do admin (WebAuthn) ────────────────────────────────────────────
// Uma linha por credencial (Touch ID do Mac, Face ID do iPhone…). Com o
// Chaveiro do iCloud, a mesma passkey costuma aparecer em todos os aparelhos.
export const adminPasskeys = pgTable("admin_passkeys", {
  /** ID da credencial em base64url. */
  id: text("id").primaryKey(),
  publicKey: text("public_key").notNull(),
  counter: bigint("counter", { mode: "number" }).notNull().default(0),
  transports: text("transports").array(),
  deviceType: text("device_type"),
  backedUp: boolean("backed_up").notNull().default(false),
  name: text("name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .default(sql`now()`),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
});

export type AdminPasskey = typeof adminPasskeys.$inferSelect;

// ── OAuth para agentes (MCP) ────────────────────────────────────────────────
// Clientes se registram sozinhos (Dynamic Client Registration). Cada
// autorização aprovada vira um grant; tokens são assinados e só valem enquanto
// o grant não for revogado.
export const oauthClients = pgTable("oauth_clients", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  redirectUris: text("redirect_uris").array().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .default(sql`now()`),
});

export const oauthGrants = pgTable("oauth_grants", {
  id: uuid("id").primaryKey().defaultRandom(),
  clientId: text("client_id")
    .notNull()
    .references(() => oauthClients.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .default(sql`now()`),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
});

export type OAuthClient = typeof oauthClients.$inferSelect;
export type OAuthGrant = typeof oauthGrants.$inferSelect;

// Tarefas pessoais. `dueDate` é um dia do calendário (sem fuso); `dueTime`
// opcional "HH:MM". Repetição: ao concluir, a próxima ocorrência vira outra
// linha e `spawnedId` aponta para ela (para desfazer a conclusão).
export const tasks = pgTable(
  "tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    notes: text("notes"),
    list: text("list").notNull().default("Pessoal"),
    dueDate: date("due_date", { mode: "string" }),
    dueTime: text("due_time"),
    repeat: text("repeat").notNull().default("none"),
    repeatDays: integer("repeat_days").array(),
    via: text("via"),
    spawnedId: uuid("spawned_id"),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`now()`),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().default(sql`now()`),
  },
  (table) => [index("tasks_open_due_idx").on(table.completedAt, table.dueDate)],
);

export type TaskRow = typeof tasks.$inferSelect;

// Salvos: links (TikTok, Instagram, X, YouTube, sites) com o conteúdo lido,
// categoria e #tags. `content` é o texto que a busca e o agente usam.
export const savedLinks = pgTable(
  "saved_links",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    url: text("url").notNull().unique(),
    platform: text("platform").notNull(),
    title: text("title"),
    author: text("author"),
    thumbnailUrl: text("thumbnail_url"),
    content: text("content"),
    /** O que é falado no vídeo (legenda automática da plataforma). */
    transcript: text("transcript"),
    summary: text("summary"),
    /** Resumo longo da IA: passos, ingredientes, pontos principais. */
    details: text("details"),
    category: text("category"),
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    note: text("note"),
    /** pending → ready | error */
    status: text("status").notNull().default("pending"),
    error: text("error"),
    /** "agent" (MCP), "shortcut" (atalho do iPhone) ou null (app) */
    via: text("via"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`now()`),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().default(sql`now()`),
  },
  (table) => [index("saved_links_created_idx").on(table.createdAt.desc()), index("saved_links_category_idx").on(table.category)],
);

export type SavedLinkRow = typeof savedLinks.$inferSelect;

// Configurações do app editáveis pela tela (IA, integrações). Segredos dentro
// de `value` vão criptografados (secret-box).
export const appSettings = pgTable("app_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().default(sql`now()`),
});

// Tokens de acesso para atalhos (ex.: "Salvar no LFNG" do iPhone). Guardamos
// só o hash; o token aparece uma vez, ao ser criado.
export const apiTokens = pgTable("api_tokens", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  prefix: text("prefix").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`now()`),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
});

// ── Candidaturas ─────────────────────────────────────────────────────────────
// Uma linha por vaga em que o Felipe se candidata (ou vai se candidatar).
// Pode vir de uma vaga coletada (`jobId`) ou ser registrada à mão/pelo agente.
// `applyMethod` diz se a candidatura sai por email (o agente envia, depois do
// sim dele) ou por formulário (ele preenche). O andamento do processo seletivo
// fica em `application_events` (linha do tempo) e no `stage` atual.
export const applications = pgTable(
  "applications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    jobId: uuid("job_id").references(() => jobPosts.id, { onDelete: "set null" }),
    company: text("company").notNull(),
    role: text("role").notNull(),
    jobUrl: text("job_url"),
    /** "email" | "form" */
    applyMethod: text("apply_method").notNull().default("form"),
    /** Email de destino ou link do formulário. */
    applyTo: text("apply_to"),
    location: text("location"),
    salary: text("salary"),
    /** to_apply → applied → in_process → offer | rejected | withdrawn | dismissed */
    status: text("status").notNull().default("to_apply"),
    /** Etapa atual em texto livre: "Triagem RH", "Entrevista técnica"… */
    stage: text("stage"),
    deadline: date("deadline", { mode: "string" }),
    /** Ajustes do CV para esta vaga (subtítulo, resumo, ordem dos bullets, skills). */
    cvVariant: jsonb("cv_variant"),
    cvLocale: text("cv_locale"),
    emailSubject: text("email_subject"),
    emailBody: text("email_body"),
    appliedAt: timestamp("applied_at", { withTimezone: true }),
    sentEmailId: text("sent_email_id"),
    contactName: text("contact_name"),
    contactEmail: text("contact_email"),
    /** Anotações livres e preparação para entrevistas (markdown). */
    notes: text("notes"),
    /** "agent" (MCP) ou null (app) */
    via: text("via"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`now()`),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().default(sql`now()`),
  },
  (table) => [
    index("applications_status_idx").on(table.status, table.updatedAt.desc()),
    index("applications_job_url_idx").on(table.jobUrl),
    index("applications_apply_to_idx").on(table.applyTo),
  ],
);

export type ApplicationRow = typeof applications.$inferSelect;

// Linha do tempo de cada candidatura: retorno da empresa, etapa nova,
// entrevista marcada, nota de preparação.
export const applicationEvents = pgTable(
  "application_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    applicationId: uuid("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    /** Quando aconteceu (pode ser no futuro, ex.: entrevista marcada). */
    at: timestamp("at", { withTimezone: true }).notNull().default(sql`now()`),
    /** applied | reply | stage | interview | offer | rejected | note */
    kind: text("kind").notNull().default("note"),
    stage: text("stage"),
    contact: text("contact"),
    body: text("body"),
    via: text("via"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`now()`),
  },
  (table) => [index("application_events_app_at_idx").on(table.applicationId, table.at)],
);

export type ApplicationEventRow = typeof applicationEvents.$inferSelect;
