// Módulos da home. Cada um devolve seus números e suas pendências; a home
// junta tudo. Módulo novo (tarefas, agenda…) = mais uma função na lista.
import { getEmailStats } from "@/lib/email/stats";
import { formatDay } from "@/lib/format-date";
import { daysUntil } from "@/lib/applications/model";
import { applicationCounts, listApplications } from "@/lib/applications/service";
import { PET_NAV, petPhoto } from "@/lib/pets/registry";
import { loadPetPage } from "@/lib/pets/repo";
import { computePetStats } from "@/lib/pets/stats";
import type { PetDTO, PetLogDTO } from "@/lib/pets/types";
import { dueLabel, groupOf, groupTasks, taskCounts, todayKey } from "@/lib/tasks/model";
import { listOpenTasks } from "@/lib/tasks/service";
import { linkStats } from "@/lib/salvos/service";

export type AlertTone = "danger" | "warn" | "info";

export type HomeAlert = {
  id: string;
  tone: AlertTone;
  source: string;
  title: string;
  detail?: string;
  href: string;
};

export type HomeModule = {
  id: string;
  title: string;
  href: string;
  icon: "pet" | "briefcase" | "inbox" | "tasks" | "bookmark";
  /** Foto (quadrada) no lugar do ícone, quando houver. */
  photo?: string;
  stats: { label: string; value: string }[];
  alerts: HomeAlert[];
  note?: string;
};

type Ctx = { locale: string; now: Date };

const plural = (n: number, one: string, many: string) => `${n} ${Math.abs(n) === 1 ? one : many}`;

/** Pendências e números de um pet (também usado pelo ponto vermelho da sidebar). */
export function petSummary(pet: PetDTO, logs: PetLogDTO[], { locale, now }: Ctx): HomeModule {
  const s = computePetStats(pet, logs, now);
  const href = `/${locale}/pets/${pet.slug}`;
  const alerts: HomeAlert[] = [];
  const alert = (id: string, tone: AlertTone, title: string, detail?: string) =>
    alerts.push({ id: `${pet.slug}:${id}`, tone, source: pet.name, title, detail, href });

  const f = s.feeding;
  if (f.dueInDays === null) alert("feed", "info", "Nenhuma alimentação registrada");
  else if (f.dueInDays < 0) alert("feed", "danger", `Alimentação atrasada ${plural(-f.dueInDays, "dia", "dias")}`, f.lastAccepted ? `última ${formatDay(f.lastAccepted.occurredAt, now)}` : undefined);
  else if (f.dueInDays === 0) alert("feed", "warn", "Alimentar hoje");

  if (s.shed.nextEstimateAt && s.shed.nextEstimateAt.getTime() < now.getTime()) {
    alert("shed", "warn", `Muda esperada desde ${formatDay(s.shed.nextEstimateAt, now)}`, s.shed.avgIntervalDays ? `média de ${s.shed.avgIntervalDays} dias` : undefined);
  }

  const w = s.water;
  if (w.dueInDays === null) alert("water", "info", "Nenhuma TPA registrada", `a cada ${pet.waterIntervalDays} dias`);
  else if (w.dueInDays < 0) alert("water", "warn", `TPA atrasada ${plural(-w.dueInDays, "dia", "dias")}`, `última ${formatDay(w.last!.occurredAt, now)}`);
  else if (w.dueInDays === 0) alert("water", "info", "TPA hoje");

  return {
    id: `pet:${pet.slug}`,
    title: pet.name,
    href,
    icon: "pet",
    photo: petPhoto(pet.slug),
    alerts,
    stats: [
      { label: "Sem comer", value: f.daysSince === null ? "—" : `${f.daysSince} d` },
      { label: "Peso", value: s.weight.last ? `${s.weight.last.data.grams} g` : "—" },
      { label: "Muda", value: s.shed.daysSince === null ? "—" : `${s.shed.daysSince} d` },
    ],
  };
}

async function petModules(ctx: Ctx): Promise<HomeModule[]> {
  const pages = await Promise.all(PET_NAV.map((p) => loadPetPage(p.slug)));
  return pages.flatMap((page) => (page ? [petSummary(page.pet, page.logs, ctx)] : []));
}

const RELATIVE = new Intl.RelativeTimeFormat("pt-BR", { numeric: "auto" });
function relative(date: Date, now: Date): string {
  const diff = date.getTime() - now.getTime();
  const hours = diff / 3_600_000;
  if (Math.abs(hours) < 1) return RELATIVE.format(Math.round(diff / 60_000), "minute");
  if (Math.abs(hours) < 24) return RELATIVE.format(Math.round(hours), "hour");
  return RELATIVE.format(Math.round(hours / 24), "day");
}

async function jobsModule({ locale, now }: Ctx): Promise<HomeModule> {
  const [counts, pending] = await Promise.all([applicationCounts(), listApplications({ status: "to_apply", limit: 200 })]);
  const href = `/${locale}/admin/candidaturas`;
  const today = todayKey(now);
  const alerts: HomeAlert[] = [];
  const urgent = pending.filter((a) => {
    const d = daysUntil(a.deadline, today);
    return d !== null && d >= 0 && d <= 3;
  });
  if (urgent.length > 0) {
    alerts.push({
      id: "applications:deadline",
      tone: "warn",
      source: "Candidaturas",
      title: urgent.length === 1 ? `Prazo perto: ${urgent[0].company}` : `${urgent.length} candidaturas com prazo nos próximos 3 dias`,
      detail: urgent.length === 1 ? urgent[0].role : urgent.map((a) => a.company).slice(0, 3).join(", "),
      href,
    });
  }
  if (counts.emailsToApply > 0) {
    alerts.push({
      id: "applications:emails",
      tone: "info",
      source: "Candidaturas",
      title: `${plural(counts.emailsToApply, "email esperando", "emails esperando")} seu ok`,
      href: `${href}?aba=email`,
    });
  }
  if (counts.formsToApply > 0) {
    alerts.push({
      id: "applications:forms",
      tone: "info",
      source: "Candidaturas",
      title: `${plural(counts.formsToApply, "formulário", "formulários")} para preencher`,
      href: `${href}?aba=forms`,
    });
  }
  return {
    id: "jobs",
    title: "Candidaturas",
    href,
    icon: "briefcase",
    stats: [
      { label: "A aplicar", value: String(counts.formsToApply + counts.emailsToApply) },
      { label: "Em processo", value: String(counts.applied + counts.in_process) },
      { label: "Propostas", value: String(counts.offer) },
    ],
    alerts,
  };
}

async function emailModule({ locale, now }: Ctx): Promise<HomeModule> {
  const email = await getEmailStats();
  return {
    id: "email",
    title: "Email",
    href: `/${locale}/admin/email/sent`,
    icon: "inbox",
    alerts: [],
    note: email.available ? undefined : (email.error ?? "Stats indisponíveis."),
    stats: [
      { label: "7 dias", value: email.available ? String(email.last7Days) : "—" },
      {
        label: "Entregues",
        value: email.deliveryRate === null ? "—" : `${Math.round(email.deliveryRate * 100)}%`,
      },
      { label: "Último", value: email.lastSentAt ? relative(email.lastSentAt, now) : "—" },
    ],
  };
}

async function salvosModule({ locale }: Ctx): Promise<HomeModule> {
  const s = await linkStats();
  return {
    id: "salvos",
    title: "Salvos",
    href: `/${locale}/admin/salvos`,
    icon: "bookmark",
    alerts: [],
    stats: [
      { label: "Links", value: String(s.total) },
      { label: "7 dias", value: String(s.week) },
      { label: "Categorias", value: String(s.categories) },
    ],
  };
}

/** Atrasadas (urgente) e de hoje (atenção); mais de 3 viram uma linha só. */
async function tasksModule({ locale, now }: Ctx): Promise<HomeModule> {
  const open = await listOpenTasks();
  const today = todayKey(now);
  const href = `/${locale}/admin/tarefas`;
  const c = taskCounts(open, today);
  const groups = groupTasks(open, today);
  const alerts: HomeAlert[] = [];
  for (const [id, tone] of [["overdue", "danger"], ["today", "warn"]] as const) {
    const items = groups.find((g) => g.id === id)?.tasks ?? [];
    if (items.length > 3) {
      alerts.push({
        id: `tasks:${id}`,
        tone,
        source: "Tarefas",
        title: id === "overdue" ? `${plural(items.length, "tarefa atrasada", "tarefas atrasadas")}` : `${items.length} tarefas para hoje`,
        detail: items.slice(0, 2).map((t) => t.title).join(", ") + "…",
        href,
      });
    } else {
      for (const t of items) {
        alerts.push({ id: `task:${t.id}`, tone, source: "Tarefas", title: t.title, detail: dueLabel(t, today) ?? undefined, href });
      }
    }
  }
  return {
    id: "tasks",
    title: "Tarefas",
    href,
    icon: "tasks",
    alerts,
    stats: [
      { label: "Hoje", value: String(c.today) },
      { label: "Atrasadas", value: String(c.overdue) },
      { label: "7 dias", value: String(open.filter((t) => groupOf(t, today) === "week").length) },
    ],
  };
}

const TONE_ORDER: Record<AlertTone, number> = { danger: 0, warn: 1, info: 2 };

/** Todos os módulos; um módulo que falhar não derruba a home. */
export async function getHomeData(ctx: Ctx): Promise<{ modules: HomeModule[]; alerts: HomeAlert[] }> {
  const results = await Promise.allSettled([tasksModule(ctx).then((m) => [m]), petModules(ctx), salvosModule(ctx).then((m) => [m]), jobsModule(ctx).then((m) => [m]), emailModule(ctx).then((m) => [m])]);
  const modules = results.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
  const alerts = modules.flatMap((m) => m.alerts).sort((a, b) => TONE_ORDER[a.tone] - TONE_ORDER[b.tone]);
  return { modules, alerts };
}
