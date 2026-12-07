// Ferramentas que um agente (Claude etc.) pode executar no app via MCP.
// Cada ferramenta chama as mesmas funções que as telas usam.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { APPLICATION_STATUSES, EVENT_KINDS, STATUS_LABELS, type ApplicationDTO } from "@/lib/applications/model";
import {
  addApplicationEvent,
  createApplication,
  findDuplicates,
  getApplication,
  listApplications,
  markApplicationSent,
  updateApplication,
} from "@/lib/applications/service";
import { getSentEmail, listSentEmails, sendOutreach } from "@/lib/email/outreach";
import { getHomeData } from "@/lib/home/modules";
import { runScrape } from "@/lib/jobs/scrape";
import { getJob, listJobs, updateJob } from "@/lib/jobs/service";
import { createPetLog, deletePetLog, updatePetLog } from "@/lib/pets/actions";
import { PET_NAV } from "@/lib/pets/registry";
import { loadPetPage } from "@/lib/pets/repo";
import { computePetStats, sortLogsDesc } from "@/lib/pets/stats";
import { PET_LOG_LABELS, PET_LOG_TYPES } from "@/lib/pets/types";
import { dueLabel, groupOf, groupTasks, repeatLabel, todayKey, type TaskDTO } from "@/lib/tasks/model";
import { PLATFORM_LABELS } from "@/lib/salvos/platforms";
import { deleteLink, getLink, listCategories, saveLink, searchLinks, topTags, updateLink, type SavedLinkDTO } from "@/lib/salvos/service";
import { createTask, deleteTask, getTask, listDoneTasks, listOpenTasks, setTaskDone, updateTask } from "@/lib/tasks/service";

const LOCALE = "pt-BR";
const DEFAULT_PET = PET_NAV[0]?.slug ?? "jorgin";

const text = (value: unknown) => ({
  content: [{ type: "text" as const, text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }],
});
const fail = (message: string) => ({ ...text(message), isError: true });

/** "2026-11-27" vira meio-dia de Brasília; ISO completo passa direto; vazio = agora. */
function parseWhen(v?: string): string | undefined {
  if (!v) return undefined;
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T12:00:00-03:00` : v;
}

const RESULT_MAP = { comeu: "accepted", recusou: "refused", regurgitou: "regurgitated" } as const;
const STATE_MAP = { descongelado: "frozen", pre_abatido: "prekilled", vivo: "live" } as const;
const REPEAT_MAP = { nao: "none", diaria: "daily", semanal: "weekly", mensal: "monthly" } as const;
const WEEKDAY_MAP: Record<string, number> = { dom: 0, seg: 1, ter: 2, qua: 3, qui: 4, sex: 5, sab: 6 };

function compactTask(t: TaskDTO, today: string) {
  return {
    id: t.id,
    tarefa: t.title,
    lista: t.list,
    data: t.dueDate,
    hora: t.dueTime,
    prazo: dueLabel(t, today),
    repete: repeatLabel(t),
    notas: t.notes,
    concluida_em: t.completedAt,
    criada_por_agente: t.via === "agent",
  };
}

/** Campos de tarefa em português → formato do serviço. */
const taskFields = {
  titulo: z.string().optional().describe("Nome da tarefa"),
  data: z.string().optional().describe("AAAA-MM-DD; string vazia remove a data"),
  hora: z.string().optional().describe("HH:MM; string vazia remove a hora"),
  lista: z.string().optional().describe("Ex.: Pessoal, Trabalho, Casa (cria a lista se não existir)"),
  repetir: z.enum(["nao", "diaria", "semanal", "mensal"]).optional(),
  dias_semana: z.array(z.enum(["dom", "seg", "ter", "qua", "qui", "sex", "sab"])).optional().describe("Para repetir=semanal"),
  notas: z.string().optional(),
};
type TaskFieldInput = { [K in keyof typeof taskFields]?: z.infer<(typeof taskFields)[K]> };

function toTaskInput(f: TaskFieldInput) {
  return Object.fromEntries(
    Object.entries({
      title: f.titulo,
      dueDate: f.data === "" ? null : f.data,
      dueTime: f.hora === "" ? null : f.hora,
      list: f.lista,
      repeat: f.repetir ? REPEAT_MAP[f.repetir] : undefined,
      repeatDays: f.dias_semana?.map((d) => WEEKDAY_MAP[d]),
      notes: f.notas,
    }).filter(([, v]) => v !== undefined),
  );
}

/** Item salvo para o agente; `conteudo` só quando pedido (busca), cortado. */
function compactSalvo(i: SavedLinkDTO, withContent = false) {
  return {
    id: i.id,
    titulo: i.title,
    link: i.url,
    plataforma: PLATFORM_LABELS[i.platform],
    autor: i.author,
    categoria: i.category,
    tags: i.tags,
    resumo: i.summary,
    nota: i.note,
    salvo_em: i.createdAt.slice(0, 10),
    ...(withContent
      ? {
          detalhes: i.details,
          conteudo: i.content?.slice(0, 4000) ?? null,
          // O que é falado no vídeo (legenda automática: pode ter erros de reconhecimento).
          transcricao: i.transcript?.slice(0, 6000) ?? null,
        }
      : {}),
  };
}

const JOB_STATUS_MAP = { novas: "new", contatadas: "contacted", dispensadas: "dismissed" } as const;

/** Campos de registro de pet em português → formato interno de `data`. */
const petFields = {
  resultado: z.enum(["comeu", "recusou", "regurgitou"]).optional().describe("Alimentação: resultado da oferta"),
  presa: z.string().optional().describe("Alimentação: ex. camundongo, rato"),
  tamanho_presa: z.string().optional().describe("Alimentação: ex. hopper, adulto"),
  peso_presa_g: z.number().optional().describe("Alimentação: peso da presa em gramas"),
  estado_presa: z.enum(["descongelado", "pre_abatido", "vivo"]).optional(),
  peso_g: z.number().optional().describe("Pesagem: peso do animal em gramas"),
  comprimento_cm: z.number().optional().describe("Pesagem: comprimento em cm"),
  muda_completa: z.boolean().optional().describe("Muda: true = completa, false = parcial"),
  motivo: z.string().optional().describe("Veterinário: motivo da consulta"),
  custo_brl: z.number().optional().describe("Veterinário: custo em reais"),
  titulo: z.string().optional().describe("Nota: título curto"),
};
type PetFieldInput = { [K in keyof typeof petFields]?: z.infer<(typeof petFields)[K]> };

function toData(f: PetFieldInput): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries({
      result: f.resultado ? RESULT_MAP[f.resultado] : undefined,
      prey: f.presa,
      preySize: f.tamanho_presa,
      preyWeightG: f.peso_presa_g,
      preyState: f.estado_presa ? STATE_MAP[f.estado_presa] : undefined,
      grams: f.peso_g,
      lengthCm: f.comprimento_cm,
      complete: f.muda_completa,
      reason: f.motivo,
      costBRL: f.custo_brl,
      title: f.titulo,
    }).filter(([, v]) => v !== undefined),
  );
}

const petSlug = z
  .string()
  .optional()
  .describe(`Pet (slug). Padrão: ${DEFAULT_PET}. Disponíveis: ${PET_NAV.map((p) => p.slug).join(", ")}`);

function compactJob(j: Awaited<ReturnType<typeof getJob>>) {
  if (!j) return null;
  return {
    id: j.id,
    titulo: j.title,
    empresa: j.company,
    local: j.location,
    fonte: j.source,
    status: j.status,
    favorita: j.starred,
    publicada_em: j.postedAt,
    url: j.url,
    palavras_chave: j.matchedKeywords,
    contatos: { emails: j.contactEmails, whatsapps: j.contactWhatsapps },
  };
}

const APP_STATUS_MAP = {
  a_aplicar: "to_apply",
  enviada: "applied",
  em_processo: "in_process",
  proposta: "offer",
  recusada: "rejected",
  desisti: "withdrawn",
  dispensada: "dismissed",
} as const satisfies Record<string, (typeof APPLICATION_STATUSES)[number]>;
const APP_STATUS_PT = Object.fromEntries(Object.entries(APP_STATUS_MAP).map(([pt, en]) => [en, pt])) as Record<string, string>;
const EVENT_KIND_MAP = {
  enviada: "applied",
  retorno: "reply",
  etapa: "stage",
  entrevista: "interview",
  proposta: "offer",
  recusa: "rejected",
  anotacao: "note",
} as const satisfies Record<string, (typeof EVENT_KINDS)[number]>;
const EVENT_KIND_PT = Object.fromEntries(Object.entries(EVENT_KIND_MAP).map(([pt, en]) => [en, pt])) as Record<string, string>;

const cvVariantSchema = z
  .object({
    subtitulo: z.string().optional().describe("Linha abaixo do nome, ex.: 'Senior Front-end Engineer · React, Next.js, TypeScript'"),
    resumo: z.string().optional().describe("2-3 linhas no topo, só com fatos do CV/site dele"),
    bullets: z
      .record(z.string(), z.array(z.number().int().min(1)))
      .optional()
      .describe("Por experiência (automind, branddi, eisa, parallel): números dos bullets do site (h1…hN), na ordem. Lista vazia esconde a experiência."),
    skills: z
      .record(z.string(), z.array(z.string()))
      .optional()
      .describe("Por categoria de skills do site (frontend, backend, data…): itens na ordem desejada"),
  })
  .describe("Ajustes do CV para a vaga. O texto dos bullets é sempre o do site; nada inventado.");
type CvVariantInput = z.infer<typeof cvVariantSchema>;
const toVariant = (v?: CvVariantInput) =>
  v ? { subtitle: v.subtitulo, summary: v.resumo, bullets: v.bullets, skills: v.skills } : undefined;

function compactApplication(a: ApplicationDTO, full = false) {
  return {
    id: a.id,
    empresa: a.company,
    vaga: a.role,
    status: APP_STATUS_PT[a.status] ?? a.status,
    etapa: a.stage,
    forma: a.applyMethod === "email" ? "email" : "formulario",
    destino: a.applyTo,
    link_vaga: a.jobUrl,
    prazo: a.deadline,
    local: a.location,
    salario: a.salary,
    aplicada_em: a.appliedAt,
    contato: a.contactName || a.contactEmail ? { nome: a.contactName, email: a.contactEmail } : null,
    atualizada_em: a.updatedAt,
    ...(full
      ? {
          notas: a.notes,
          idioma_cv: a.cvLocale,
          cv_variante: a.cvVariant,
          email: a.emailSubject || a.emailBody ? { assunto: a.emailSubject, corpo: a.emailBody } : null,
          email_enviado_id: a.sentEmailId,
          linha_do_tempo: a.events?.map((e) => ({
            id: e.id,
            quando: e.at,
            tipo: EVENT_KIND_PT[e.kind] ?? e.kind,
            etapa: e.stage,
            contato: e.contact,
            texto: e.body,
          })),
        }
      : {}),
  };
}

export function createMcpServer() {
  const pets = PET_NAV.map((p) => `${p.name} (${p.kind}, slug "${p.slug}")`).join("; ");
  const instructions = [
    "App pessoal do Felipe (lfng.dev): cuidados com os pets, vagas de emprego e emails de contato.",
    `Pets do Felipe: ${pets}. Qualquer pergunta ou registro sobre eles (comeu, pesou, trocou de pele, TPA, veterinário, "como ele está?") usa estas ferramentas pet_* — mesmo que o MCP não seja citado.`,
    "Tarefas e lembretes do Felipe ('me lembra de…', 'anota pra fazer…', 'o que tenho pra fazer?', 'marca X como feita') usam tarefas_*.",
    "Links que o Felipe manda para guardar ('salva isso', um link solto de TikTok/Instagram/X/YouTube/site) usam salvos_salvar. Perguntas que podem estar respondidas no que ele salvou ('como faço aquela polenta?', 'tinha um treino de mobilidade…', receitas, dicas, tutoriais) usam salvos_buscar primeiro: responda com base no conteúdo salvo e cite o link de onde veio; se não achar, diga que não está nos salvos antes de responder por conta própria.",
    "Perguntas sobre vagas coletadas usam vagas_*; 'o que tenho pra hoje?' usa resumo_do_dia.",
    "Candidaturas (vagas em que o Felipe aplicou ou vai aplicar) usam candidaturas_*. Antes de propor uma vaga nova, rode candidaturas_verificar com o link, o email de destino e a empresa para não repetir; registre cada vaga escolhida com candidaturas_registrar (forma 'email' quando o anúncio pede o CV por email, 'formulario' quando é Gupy/LinkedIn/site). Quando ele contar um retorno de processo seletivo ('me chamaram pra entrevista', 'passei pra próxima etapa', 'recusaram'), use candidaturas_anotar na candidatura certa; para preparar uma entrevista, leia candidaturas_detalhe (linha do tempo e notas).",
    "Candidatura por email: monte o CV ajustado (cv_variante) e o email, registre com candidaturas_registrar, mostre ao Felipe o rascunho completo (destinatário, assunto, corpo, anexo) e só chame email_enviar com candidatura_id depois do sim dele para aquele email. Várias de uma vez podem ser aprovadas em lote, mas cada email precisa estar no lote que ele aprovou.",
    "Datas no fuso de São Paulo. Para enviar email, mostre o rascunho completo e peça confirmação explícita antes de chamar email_enviar.",
  ].join("\n");
  const server = new McpServer({ name: "lfng", version: "1.0.0" }, { instructions });

  // ── Geral ─────────────────────────────────────────────────────────────────
  server.registerTool(
    "resumo_do_dia",
    {
      title: "Resumo do dia",
      description: "Pendências e números de todos os módulos (tarefas, pets, salvos, vagas, email) por urgência e os números principais. Use para 'o que tenho pra hoje?'.",
      annotations: { readOnlyHint: true },
    },
    async () => {
      const { modules, alerts } = await getHomeData({ locale: LOCALE, now: new Date() });
      return text({
        pendencias: alerts.map((a) => ({ urgencia: a.tone, origem: a.source, titulo: a.title, detalhe: a.detail })),
        modulos: modules.map((m) => ({ modulo: m.title, ...Object.fromEntries(m.stats.map((s) => [s.label, s.value])), obs: m.note })),
      });
    },
  );

  // ── Pets ──────────────────────────────────────────────────────────────────
  server.registerTool(
    "pet_status",
    {
      title: "Status do pet",
      description: `Como está o pet (${PET_NAV.map((p) => p.name).join(", ")}): dias sem comer, próxima alimentação, peso, muda, TPA.`,
      inputSchema: { pet: petSlug },
      annotations: { readOnlyHint: true },
    },
    async ({ pet }) => {
      const page = await loadPetPage(pet ?? DEFAULT_PET);
      if (!page) return fail("Pet não encontrado.");
      const s = computePetStats(page.pet, page.logs);
      return text({
        pet: page.pet,
        alimentacao: { dias_sem_comer: s.feeding.daysSince, proxima_em_dias: s.feeding.dueInDays, ultima: s.feeding.lastAccepted },
        peso: { atual_g: s.weight.last?.data.grams ?? null, anterior_g: s.weight.previous?.data.grams ?? null, dias_sem_pesar: s.weight.daysSince },
        muda: { dias_desde: s.shed.daysSince, media_intervalo_dias: s.shed.avgIntervalDays, estimativa_proxima: s.shed.nextEstimateAt },
        tpa: { dias_desde: s.water.daysSince, proxima_em_dias: s.water.dueInDays },
      });
    },
  );

  server.registerTool(
    "pet_registrar",
    {
      title: "Registrar cuidado do pet",
      description:
        "Registra alimentação, pesagem, muda, TPA (troca parcial de água), veterinário ou nota. Ex.: 'alimentei o Jorgin com rato de 30 g' → tipo=feeding, resultado=comeu, presa=rato, peso_presa_g=30.",
      inputSchema: {
        pet: petSlug,
        tipo: z.enum(PET_LOG_TYPES).describe(PET_LOG_TYPES.map((t) => `${t}=${PET_LOG_LABELS[t]}`).join(", ")),
        quando: z.string().optional().describe("ISO 8601 ou YYYY-MM-DD. Padrão: agora"),
        observacoes: z.string().optional(),
        ...petFields,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async ({ pet, tipo, quando, observacoes, ...fields }) => {
      const data = toData(fields);
      if (tipo === "feeding" && !data.result) data.result = "accepted";
      const r = await createPetLog({
        slug: pet ?? DEFAULT_PET,
        type: tipo,
        occurredAt: parseWhen(quando),
        data,
        notes: observacoes,
        via: "agent",
      });
      if (!r.ok) return fail(`${r.error}${r.fields ? ` ${JSON.stringify(r.fields)}` : ""}`);
      return text({ registrado: r.value });
    },
  );

  server.registerTool(
    "pet_historico",
    {
      title: "Histórico do pet",
      description: "Registros do pet do mais recente ao mais antigo, com filtro opcional por tipo.",
      inputSchema: {
        pet: petSlug,
        tipo: z.enum(PET_LOG_TYPES).optional(),
        limite: z.number().int().min(1).max(200).optional().describe("Padrão: 20"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ pet, tipo, limite }) => {
      const page = await loadPetPage(pet ?? DEFAULT_PET);
      if (!page) return fail("Pet não encontrado.");
      const logs = sortLogsDesc(page.logs).filter((l) => !tipo || l.type === tipo);
      return text({ total: logs.length, registros: logs.slice(0, limite ?? 20) });
    },
  );

  server.registerTool(
    "pet_editar_registro",
    {
      title: "Editar registro do pet",
      description: "Corrige data, observações ou dados de um registro (use o id do histórico).",
      inputSchema: { pet: petSlug, id: z.string(), quando: z.string().optional(), observacoes: z.string().optional(), ...petFields },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ pet, id, quando, observacoes, ...fields }) => {
      const data = toData(fields);
      const r = await updatePetLog({
        slug: pet ?? DEFAULT_PET,
        id,
        occurredAt: parseWhen(quando),
        notes: observacoes,
        data: Object.keys(data).length ? data : undefined,
      });
      return r.ok ? text({ atualizado: r.value }) : fail(r.error);
    },
  );

  server.registerTool(
    "pet_excluir_registro",
    {
      title: "Excluir registro do pet",
      description: "Exclui um registro do histórico. Não dá para desfazer: confirme com o usuário antes.",
      inputSchema: { pet: petSlug, id: z.string() },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    },
    async ({ pet, id }) => {
      const r = await deletePetLog(pet ?? DEFAULT_PET, id);
      return r.ok ? text({ excluido: id }) : fail(r.error);
    },
  );

  // ── Tarefas ───────────────────────────────────────────────────────────────
  server.registerTool(
    "tarefas_listar",
    {
      title: "Listar tarefas",
      description: "Tarefas abertas agrupadas (atrasadas, hoje, próximos 7 dias, mais tarde, sem data) ou as concluídas nos últimos 30 dias.",
      inputSchema: {
        filtro: z.enum(["abertas", "hoje", "atrasadas", "semana", "concluidas"]).optional().describe("Padrão: abertas"),
        lista: z.string().optional().describe("Só uma lista, ex.: Trabalho"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ filtro, lista }) => {
      const today = todayKey();
      const byList = (t: TaskDTO) => !lista || t.list.toLowerCase() === lista.toLowerCase();
      if (filtro === "concluidas") {
        return text({ hoje: today, concluidas: (await listDoneTasks()).filter(byList).map((t) => compactTask(t, today)) });
      }
      let open = (await listOpenTasks()).filter(byList);
      if (filtro === "hoje") open = open.filter((t) => ["overdue", "today"].includes(groupOf(t, today)));
      if (filtro === "atrasadas") open = open.filter((t) => groupOf(t, today) === "overdue");
      if (filtro === "semana") open = open.filter((t) => ["overdue", "today", "week"].includes(groupOf(t, today)));
      return text({
        hoje: today,
        grupos: groupTasks(open, today).map((g) => ({ grupo: g.title, tarefas: g.tasks.map((t) => compactTask(t, today)) })),
      });
    },
  );

  server.registerTool(
    "tarefas_criar",
    {
      title: "Criar tarefa",
      description:
        "Cria uma tarefa/lembrete. Mais simples: passe `texto` em linguagem natural (ex.: 'pagar a fatura sexta 10h #casa', 'academia toda seg, qua e sex') — data, hora, repetição e #lista saem dele. Campos explícitos têm prioridade sobre o texto.",
      inputSchema: { texto: z.string().optional().describe("Frase em português com data/hora/#lista"), ...taskFields },
    },
    async ({ texto, ...f }) => {
      const input = toTaskInput(f);
      if (!texto && !input.title) return fail("Informe `texto` ou `titulo`.");
      const result = await createTask({ ...(texto ? { text: texto } : {}), ...input }, { via: "agent" });
      if (!result.ok) return fail(result.error);
      return text({ criada: compactTask(result.value, todayKey()) });
    },
  );

  server.registerTool(
    "tarefas_concluir",
    {
      title: "Concluir tarefa",
      description: "Marca como feita (ou reabre com desfazer=true). Se ela repete, a próxima ocorrência é criada e devolvida. Use o id de tarefas_listar.",
      inputSchema: { id: z.string(), desfazer: z.boolean().optional() },
    },
    async ({ id, desfazer }) => {
      const result = await setTaskDone(id, !desfazer);
      if (!result.ok) return fail(result.error);
      const today = todayKey();
      return text({ tarefa: compactTask(result.value.task, today), proxima: result.value.next ? compactTask(result.value.next, today) : null });
    },
  );

  server.registerTool(
    "tarefas_editar",
    {
      title: "Editar tarefa",
      description: "Muda nome, data, hora, lista, repetição ou notas de uma tarefa (use o id de tarefas_listar).",
      inputSchema: { id: z.string(), ...taskFields },
    },
    async ({ id, ...f }) => {
      const result = await updateTask(id, toTaskInput(f));
      if (!result.ok) return fail(result.error);
      return text({ tarefa: compactTask(result.value, todayKey()) });
    },
  );

  server.registerTool(
    "tarefas_excluir",
    {
      title: "Excluir tarefa",
      description: "Apaga uma tarefa. Não dá para desfazer: confirme com o usuário antes. Para tarefa feita, prefira tarefas_concluir.",
      inputSchema: { id: z.string() },
      annotations: { destructiveHint: true },
    },
    async ({ id }) => {
      const task = await getTask(id);
      const result = await deleteTask(id);
      if (!result.ok) return fail(result.error);
      return text({ excluida: task?.title ?? id });
    },
  );

  // ── Salvos ────────────────────────────────────────────────────────────────
  server.registerTool(
    "salvos_salvar",
    {
      title: "Salvar link",
      description:
        "Guarda um link (TikTok, Instagram, X, YouTube ou site): o app lê legenda/texto e a IA do app categoriza. Se voltar sem categoria (IA do app não configurada), escolha uma das categorias existentes (salvos_categorias) e chame salvos_editar.",
      inputSchema: {
        url: z.string().describe("O link"),
        nota: z.string().optional().describe("Algo que o Felipe disse sobre o link"),
        categoria: z.string().optional().describe("Só se o Felipe pedir uma categoria específica"),
        tags: z.array(z.string()).optional(),
      },
    },
    async ({ url, nota, categoria, tags }) => {
      const r = await saveLink({ url, note: nota, category: categoria, tags }, "agent");
      if ("error" in r) return fail(r.error);
      return text({ ja_estava_salvo: r.duplicate, aviso: r.warning ?? null, salvo: compactSalvo(r.item) });
    },
  );

  server.registerTool(
    "salvos_buscar",
    {
      title: "Buscar nos salvos",
      description:
        "Busca nos links salvos (título, resumo, legenda/texto, transcrição do vídeo, tags, nota) e devolve o conteúdo de cada um para você responder. Use palavras-chave curtas e tente variações (ex.: 'polenta', 'fubá', 'angu'); '#tag' filtra por tag. Sem `consulta`, lista os mais recentes.",
      inputSchema: {
        consulta: z.string().optional(),
        categoria: z.string().optional().describe("Filtra por categoria (veja salvos_categorias)"),
        limite: z.number().int().min(1).max(20).optional().describe("Padrão: 8"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ consulta, categoria, limite }) => {
      const { items, total } = await searchLinks({ q: consulta ?? "", category: categoria ?? null, limit: limite ?? 8 });
      return text({ total, itens: items.map((i) => compactSalvo(i, true)) });
    },
  );

  server.registerTool(
    "salvos_categorias",
    {
      title: "Categorias e tags dos salvos",
      description: "Categorias existentes (com quantidade) e as tags mais usadas.",
      annotations: { readOnlyHint: true },
    },
    async () => {
      const [cats, tags] = await Promise.all([listCategories(), topTags(40)]);
      return text({ categorias: cats.map((c) => ({ nome: c.name, links: c.count })), tags: tags.map((t) => t.tag) });
    },
  );

  server.registerTool(
    "salvos_editar",
    {
      title: "Editar salvo",
      description: "Muda título, categoria, tags (lista completa, substitui as atuais) ou nota de um link salvo.",
      inputSchema: {
        id: z.string(),
        titulo: z.string().optional(),
        categoria: z.string().optional().describe("String vazia remove a categoria"),
        tags: z.array(z.string()).optional(),
        nota: z.string().optional(),
      },
    },
    async ({ id, titulo, categoria, tags, nota }) => {
      const input = Object.fromEntries(
        Object.entries({ title: titulo, category: categoria === "" ? null : categoria, tags, note: nota }).filter(([, v]) => v !== undefined),
      );
      const r = await updateLink(id, input);
      if (r === null) return fail("Link não encontrado.");
      if (typeof r === "string") return fail(r);
      return text({ salvo: compactSalvo(r) });
    },
  );

  server.registerTool(
    "salvos_excluir",
    {
      title: "Excluir salvo",
      description: "Remove um link dos salvos. Confirme com o usuário antes.",
      inputSchema: { id: z.string() },
      annotations: { destructiveHint: true },
    },
    async ({ id }) => {
      const item = await getLink(id);
      if (!item || !(await deleteLink(id))) return fail("Link não encontrado.");
      return text({ excluido: item.title ?? item.url });
    },
  );

  // ── Vagas ─────────────────────────────────────────────────────────────────
  server.registerTool(
    "vagas_listar",
    {
      title: "Listar vagas",
      description: "Vagas coletadas das fontes públicas, das mais recentes para as mais antigas. Ex.: 'tem vaga nova de React remota?' → status=novas, busca=react remoto.",
      inputSchema: {
        status: z.enum(["novas", "contatadas", "dispensadas", "todas"]).optional().describe("Padrão: novas"),
        busca: z.string().optional().describe("Texto no título, corpo ou empresa"),
        favoritas: z.boolean().optional(),
        limite: z.number().int().min(1).max(50).optional().describe("Padrão: 15"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ status, busca, favoritas, limite }) => {
      const st = status ?? "novas";
      const r = await listJobs({
        status: st === "todas" ? null : JOB_STATUS_MAP[st],
        q: busca,
        starredOnly: favoritas,
        limit: limite ?? 15,
      });
      return text({ total: r.total, vagas: r.data.map((j) => ({ ...compactJob(j), resumo: j.body.slice(0, 280) })) });
    },
  );

  server.registerTool(
    "vagas_detalhe",
    {
      title: "Detalhe da vaga",
      description: "Texto completo e contatos de uma vaga.",
      inputSchema: { id: z.string() },
      annotations: { readOnlyHint: true },
    },
    async ({ id }) => {
      const job = await getJob(id).catch(() => null);
      return job ? text({ ...compactJob(job), texto: job.body }) : fail("Vaga não encontrada.");
    },
  );

  server.registerTool(
    "vagas_atualizar",
    {
      title: "Atualizar vaga",
      description: "Marca a vaga como contatada/dispensada/nova e/ou favorita.",
      inputSchema: {
        id: z.string(),
        status: z.enum(["novas", "contatadas", "dispensadas"]).optional(),
        favorita: z.boolean().optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ id, status, favorita }) => {
      const r = await updateJob(id, { status: status ? JOB_STATUS_MAP[status] : undefined, starred: favorita });
      return r.ok ? text({ atualizada: compactJob(r.value) }) : fail(r.error);
    },
  );

  server.registerTool(
    "vagas_buscar_agora",
    {
      title: "Buscar vagas agora",
      description: "Roda a coleta nas fontes públicas agora (normalmente roda todo dia às 20h). Demora até ~1 min.",
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async () => text(await runScrape()),
  );

  // ── Candidaturas ──────────────────────────────────────────────────────────
  server.registerTool(
    "candidaturas_listar",
    {
      title: "Listar candidaturas",
      description:
        "Candidaturas registradas: a aplicar (formulários e emails pendentes), em andamento e encerradas, com etapa atual e prazo.",
      inputSchema: {
        status: z.array(z.enum(Object.keys(APP_STATUS_MAP) as [keyof typeof APP_STATUS_MAP, ...(keyof typeof APP_STATUS_MAP)[]])).optional().describe("Padrão: todas"),
        forma: z.enum(["email", "formulario"]).optional(),
        busca: z.string().optional().describe("Empresa, vaga ou texto das notas"),
        limite: z.number().int().min(1).max(200).optional().describe("Padrão: 50"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ status, forma, busca, limite }) => {
      const rows = await listApplications({
        status: status?.map((s) => APP_STATUS_MAP[s]),
        method: forma === "formulario" ? "form" : forma,
        q: busca,
        limit: limite ?? 50,
      });
      return text({ total: rows.length, candidaturas: rows.map((a) => compactApplication(a)) });
    },
  );

  server.registerTool(
    "candidaturas_detalhe",
    {
      title: "Detalhe da candidatura",
      description: "Tudo de uma candidatura: linha do tempo do processo seletivo, notas de preparação, email e ajustes do CV.",
      inputSchema: { id: z.string() },
      annotations: { readOnlyHint: true },
    },
    async ({ id }) => {
      const a = await getApplication(id);
      return a ? text(compactApplication(a, true)) : fail("Candidatura não encontrada.");
    },
  );

  server.registerTool(
    "candidaturas_verificar",
    {
      title: "Verificar duplicadas",
      description:
        "Confere se uma vaga já foi registrada ou contatada (mesmo link, mesmo email ou domínio de destino, mesma empresa) e se algum dos emails já recebeu mensagem do lfng.dev. Emails mandados por outra conta (ex.: Gmail) não aparecem aqui: confira lá também.",
      inputSchema: {
        links: z.array(z.string()).optional(),
        emails: z.array(z.string()).optional(),
        empresas: z.array(z.string()).optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ links, emails, empresas }) => {
      const hits = await findDuplicates({ urls: links, emails, companies: empresas });
      let enviados_lfng: { para: string[]; assunto: string; em: string }[] | string = [];
      if (emails?.length) {
        const wanted = new Set(emails.map((e) => e.trim().toLowerCase()));
        const r = await listSentEmails(100);
        enviados_lfng = r.ok
          ? r.data
              .filter((m) => (m.to ?? []).some((t: string) => wanted.has(t.toLowerCase())))
              .map((m) => ({ para: m.to, assunto: m.subject, em: m.created_at }))
          : `não consegui consultar: ${r.error}`;
      }
      return text({ duplicada: hits.length > 0 || (Array.isArray(enviados_lfng) && enviados_lfng.length > 0), registros: hits, enviados_lfng });
    },
  );

  server.registerTool(
    "candidaturas_registrar",
    {
      title: "Registrar candidatura",
      description:
        "Registra uma vaga escolhida para candidatura (achada na web ou entre as coletadas). Recusa duplicadas (mesmo link ou destino) a menos que permitir_duplicada=true. Não envia nada.",
      inputSchema: {
        empresa: z.string(),
        vaga: z.string().describe("Título da vaga"),
        forma: z.enum(["email", "formulario"]),
        destino: z.string().optional().describe("Email do anúncio (forma=email) ou link do formulário (forma=formulario)"),
        link_vaga: z.string().optional().describe("Link do anúncio onde a vaga foi lida"),
        vaga_id: z.string().optional().describe("Id de uma vaga coletada (vagas_listar), se vier de lá"),
        local: z.string().optional().describe("Ex.: 'Remoto, LatAm', 'Remoto Brasil, PJ'"),
        salario: z.string().optional(),
        prazo: z.string().optional().describe("AAAA-MM-DD"),
        idioma_cv: z.enum(["pt-BR", "en"]).optional().describe("Padrão: pt-BR"),
        cv_variante: cvVariantSchema.optional(),
        email_assunto: z.string().optional(),
        email_corpo: z.string().optional(),
        contato_nome: z.string().optional(),
        contato_email: z.string().optional(),
        notas: z.string().optional().describe("Por que combina, ressalvas, respostas prontas do formulário"),
        permitir_duplicada: z.boolean().optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async (i) => {
      const r = await createApplication(
        {
          company: i.empresa,
          role: i.vaga,
          applyMethod: i.forma === "formulario" ? "form" : "email",
          applyTo: i.destino,
          jobUrl: i.link_vaga,
          jobId: i.vaga_id,
          location: i.local,
          salary: i.salario,
          deadline: i.prazo,
          cvLocale: i.idioma_cv,
          cvVariant: toVariant(i.cv_variante),
          emailSubject: i.email_assunto,
          emailBody: i.email_corpo,
          contactName: i.contato_nome,
          contactEmail: i.contato_email,
          notes: i.notas,
          via: "agent",
        },
        { allowDuplicate: i.permitir_duplicada },
      );
      return r.ok ? text({ registrada: compactApplication(r.value) }) : fail(r.error);
    },
  );

  server.registerTool(
    "candidaturas_atualizar",
    {
      title: "Atualizar candidatura",
      description:
        "Muda status, etapa, prazo, notas, email ou ajustes do CV de uma candidatura. Para registrar um retorno da empresa, prefira candidaturas_anotar (fica na linha do tempo).",
      inputSchema: {
        id: z.string(),
        status: z.enum(Object.keys(APP_STATUS_MAP) as [keyof typeof APP_STATUS_MAP, ...(keyof typeof APP_STATUS_MAP)[]]).optional(),
        etapa: z.string().optional(),
        prazo: z.string().optional().describe("AAAA-MM-DD; string vazia remove"),
        destino: z.string().optional(),
        local: z.string().optional(),
        salario: z.string().optional(),
        idioma_cv: z.enum(["pt-BR", "en"]).optional(),
        cv_variante: cvVariantSchema.optional(),
        email_assunto: z.string().optional(),
        email_corpo: z.string().optional(),
        contato_nome: z.string().optional(),
        contato_email: z.string().optional(),
        notas: z.string().optional().describe("Substitui as notas inteiras"),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async (i) => {
      const r = await updateApplication(i.id, {
        status: i.status ? APP_STATUS_MAP[i.status] : undefined,
        stage: i.etapa,
        deadline: i.prazo,
        applyTo: i.destino,
        location: i.local,
        salary: i.salario,
        cvLocale: i.idioma_cv,
        cvVariant: toVariant(i.cv_variante),
        emailSubject: i.email_assunto,
        emailBody: i.email_corpo,
        contactName: i.contato_nome,
        contactEmail: i.contato_email,
        notes: i.notas,
        via: "agent",
      });
      return r.ok ? text({ atualizada: compactApplication(r.value) }) : fail(r.error);
    },
  );

  server.registerTool(
    "candidaturas_anotar",
    {
      title: "Anotar no processo seletivo",
      description:
        "Adiciona um acontecimento à linha do tempo da candidatura: retorno, nova etapa, entrevista marcada, proposta, recusa ou anotação de preparação. Atualiza a etapa atual e o status quando fizer sentido.",
      inputSchema: {
        id: z.string(),
        tipo: z.enum(Object.keys(EVENT_KIND_MAP) as [keyof typeof EVENT_KIND_MAP, ...(keyof typeof EVENT_KIND_MAP)[]]),
        texto: z.string().optional().describe("O que aconteceu, nas palavras dele; para entrevista: com quem, formato, o que pediram"),
        etapa: z.string().optional().describe("Ex.: 'Triagem RH', 'Entrevista técnica', 'Case', 'Entrevista final'"),
        contato: z.string().optional().describe("Quem falou com ele (nome, cargo, email)"),
        data: z.string().optional().describe("AAAA-MM-DD ou ISO com hora; padrão: agora. Pode ser futura (entrevista marcada)"),
        status: z.enum(Object.keys(APP_STATUS_MAP) as [keyof typeof APP_STATUS_MAP, ...(keyof typeof APP_STATUS_MAP)[]]).optional().describe("Força um status; sem isto, o tipo decide"),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async (i) => {
      const r = await addApplicationEvent(i.id, {
        kind: EVENT_KIND_MAP[i.tipo],
        body: i.texto,
        stage: i.etapa,
        contact: i.contato,
        at: i.data,
        status: i.status ? APP_STATUS_MAP[i.status] : undefined,
        via: "agent",
      });
      return r.ok ? text(compactApplication(r.value, true)) : fail(r.error);
    },
  );

  // ── Email ─────────────────────────────────────────────────────────────────
  server.registerTool(
    "email_enviar",
    {
      title: "Enviar email",
      description:
        "Envia um email de ola@lfng.dev (pt-BR) ou hi@lfng.dev (en), opcionalmente com o CV anexado. Com candidatura_id, anexa o CV ajustado daquela candidatura e marca como enviada. ANTES de chamar, mostre destinatário, assunto, corpo e anexo completos ao usuário e só envie com confirmação explícita para aquele email.",
      inputSchema: {
        para: z.array(z.string()).min(1).describe("Endereços de destino"),
        assunto: z.string(),
        corpo: z.string().describe("Texto do email (markdown simples)"),
        idioma: z.enum(["pt-BR", "en"]).optional().describe("Padrão: pt-BR (ou o idioma do CV da candidatura)"),
        anexar_cv: z.boolean().optional().describe("Anexa o CV padrão do site"),
        candidatura_id: z.string().optional().describe("Anexa o CV ajustado desta candidatura e a marca como enviada"),
        cv_variante: cvVariantSchema.optional().describe("CV ajustado avulso (sem candidatura registrada)"),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    },
    async ({ para, assunto, corpo, idioma, anexar_cv, candidatura_id, cv_variante }) => {
      const app = candidatura_id ? await getApplication(candidatura_id) : null;
      if (candidatura_id && !app) return fail("Candidatura não encontrada.");
      if (app && app.status !== "to_apply") return fail(`Esta candidatura já está como "${STATUS_LABELS[app.status]}". Nada enviado.`);
      const locale = idioma ?? app?.cvLocale ?? "pt-BR";
      const r = await sendOutreach({
        to: para,
        subject: assunto,
        body: corpo,
        locale,
        attachCv: anexar_cv || !!app,
        cvVariant: app?.cvVariant ?? toVariant(cv_variante),
        cvCompany: app?.company,
      });
      if (!r.ok) return fail(r.error);
      if (app) {
        await updateApplication(app.id, { emailSubject: assunto, emailBody: corpo, via: "agent" });
        const marked = await markApplicationSent(app.id, r.id, "agent");
        return text({ enviado: true, id: r.id, candidatura: marked.ok ? compactApplication(marked.value) : null });
      }
      return text({ enviado: true, id: r.id });
    },
  );

  server.registerTool(
    "email_enviados",
    {
      title: "Emails enviados",
      description: "Últimos emails enviados, com status de entrega.",
      inputSchema: { limite: z.number().int().min(1).max(100).optional().describe("Padrão: 20") },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ limite }) => {
      const r = await listSentEmails(limite ?? 20);
      return r.ok ? text(r.data) : fail(r.error);
    },
  );

  server.registerTool(
    "email_status",
    {
      title: "Status de um email",
      description: "Detalhes e último evento (entregue, aberto, devolvido…) de um email enviado.",
      inputSchema: { id: z.string() },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ id }) => {
      const r = await getSentEmail(id);
      return r.ok ? text(r.data) : fail(r.error);
    },
  );

  return server;
}

