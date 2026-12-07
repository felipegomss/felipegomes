"use client";

import { useMemo, useState, type ChangeEvent } from "react";
import { useParams } from "next/navigation";
import {
  BotIcon,
  CalendarClockIcon,
  CheckIcon,
  ExternalLinkIcon,
  FileTextIcon,
  MailIcon,
  PlusIcon,
  SendIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import {
  APPLICATION_STATUSES,
  EVENT_KINDS,
  EVENT_LABELS,
  STATUS_LABELS,
  daysUntil,
  tabOf,
  type ApplicationDTO,
  type ApplicationStatus,
  type ApplicationTab,
  type EventKind,
} from "@/lib/applications/model";

const TABS: { id: ApplicationTab; label: string; empty: string }[] = [
  { id: "forms", label: "Formulários", empty: "Nenhum formulário pendente. Quando o Claude achar vagas por formulário, elas aparecem aqui." },
  { id: "email", label: "Por email", empty: "Nenhum email esperando seu ok." },
  { id: "active", label: "Em andamento", empty: "Nada em andamento ainda." },
  { id: "closed", label: "Encerradas", empty: "Nada encerrado." },
];

const STATUS_TONE: Record<ApplicationStatus, string> = {
  to_apply: "text-sky-700 dark:text-sky-400",
  applied: "text-muted-foreground",
  in_process: "text-amber-700 dark:text-amber-400",
  offer: "text-emerald-700 dark:text-emerald-400",
  rejected: "text-muted-foreground",
  withdrawn: "text-muted-foreground",
  dismissed: "text-muted-foreground",
};

const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const fmtDay = (key: string) => {
  const [, m, d] = key.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]}`;
};
const fmtWhen = (iso: string) => {
  const d = new Date(iso);
  const day = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "numeric", month: "short" }).format(d);
  const time = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" }).format(d);
  return time === "12:00" ? day : `${day}, ${time}`;
};

function deadlineLabel(deadline: string | null, today: string) {
  const n = daysUntil(deadline, today);
  if (n === null || !deadline) return null;
  if (n < 0) return { text: `prazo passou (${fmtDay(deadline)})`, tone: "text-muted-foreground line-through" };
  if (n === 0) return { text: "prazo hoje", tone: "text-red-700 dark:text-red-400" };
  if (n <= 3) return { text: `prazo em ${n} ${n === 1 ? "dia" : "dias"}`, tone: "text-red-700 dark:text-red-400" };
  return { text: `até ${fmtDay(deadline)}`, tone: "text-muted-foreground" };
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  const body = (await res.json().catch(() => ({}))) as { data?: T; error?: string };
  if (!res.ok) throw new Error(body.error ?? "Erro.");
  return body.data as T;
}

export function ApplicationsView({ initial, today, initialTab }: { initial: ApplicationDTO[]; today: string; initialTab?: string }) {
  const { locale } = useParams<{ locale: string }>();
  const [items, setItems] = useState(initial);
  const [tab, setTab] = useState<ApplicationTab>(() => {
    if (TABS.some((t) => t.id === initialTab)) return initialTab as ApplicationTab;
    // Abre na primeira aba com algo para ele fazer.
    return (["forms", "email", "active"] as const).find((t) => initial.some((a) => tabOf(a) === t)) ?? "forms";
  });
  const [selected, setSelected] = useState<ApplicationDTO | null>(null);
  const [confirmSend, setConfirmSend] = useState<ApplicationDTO | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const counts = useMemo(() => {
    const c: Record<ApplicationTab, number> = { forms: 0, email: 0, active: 0, closed: 0 };
    for (const a of items) c[tabOf(a)]++;
    return c;
  }, [items]);
  const visible = items.filter((a) => tabOf(a) === tab);

  function replace(updated: ApplicationDTO) {
    setItems((prev) => {
      const exists = prev.some((a) => a.id === updated.id);
      return exists ? prev.map((a) => (a.id === updated.id ? { ...a, ...updated } : a)) : [updated, ...prev];
    });
    setSelected((s) => (s?.id === updated.id ? { ...s, ...updated } : s));
  }

  async function run(id: string, fn: () => Promise<void>) {
    setBusy(id);
    setError(null);
    try {
      await fn();
    } catch (e) {
      if (e instanceof Error && e.message === "Unauthorized") window.location.href = `/${locale}/admin/login`;
      setError(e instanceof Error ? e.message : "Erro.");
    } finally {
      setBusy(null);
    }
  }

  const setStatus = (a: ApplicationDTO, status: ApplicationStatus) =>
    run(a.id, async () => replace(await api<ApplicationDTO>(`/api/applications/${a.id}`, { method: "PATCH", body: JSON.stringify({ status }) })));

  async function openDetail(a: ApplicationDTO) {
    setSelected(a);
    await run(a.id, async () => replace(await api<ApplicationDTO>(`/api/applications/${a.id}`)));
  }

  const current = TABS.find((t) => t.id === tab)!;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h1 className="font-heading text-2xl font-semibold tracking-tight">Candidaturas</h1>
          <p className="text-sm text-muted-foreground">
            Vagas que o Claude separou para você, e o andamento de cada processo seletivo.
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={() => setCreating(true)}>
          <PlusIcon className="size-3.5" />
          Adicionar
        </Button>
      </div>

      <Tabs value={tab} onValueChange={(v) => setTab(v as ApplicationTab)} className="max-md:w-full">
        <TabsList className="max-md:grid max-md:w-full max-md:grid-cols-4">
          {TABS.map((t) => (
            <TabsTrigger key={t.id} value={t.id} className="max-md:px-1">
              {t.label}
              {counts[t.id] > 0 && <span className="ml-1 tabular-nums text-muted-foreground">{counts[t.id]}</span>}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      {error && <p className="text-sm text-destructive">{error}</p>}

      {visible.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">{current.empty}</p>
      ) : (
        <ul className="divide-y divide-border border-y border-border">
          {visible.map((a) => {
            const dl = deadlineLabel(a.deadline, today);
            const target = a.applyMethod === "form" ? a.applyTo || a.jobUrl : a.jobUrl;
            return (
              <li key={a.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:gap-4">
                <button type="button" onClick={() => openDetail(a)} className="min-w-0 flex-1 text-left outline-none focus-visible:bg-muted">
                  <div className="flex items-baseline gap-2">
                    <span className="truncate font-medium">{a.company}</span>
                    {a.via === "agent" && <BotIcon aria-label="Adicionada pelo Claude" className="size-3 shrink-0 text-muted-foreground" />}
                  </div>
                  <div className="truncate text-sm">{a.role}</div>
                  <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                    {tab === "active" || tab === "closed" ? (
                      <span className={STATUS_TONE[a.status]}>{a.stage || STATUS_LABELS[a.status]}</span>
                    ) : null}
                    {dl && <span className={dl.tone}>{dl.text}</span>}
                    {a.location && <span>{a.location}</span>}
                    {a.salary && <span>{a.salary}</span>}
                    {a.appliedAt && tab !== "forms" && <span>aplicou {fmtWhen(a.appliedAt)}</span>}
                  </div>
                </button>

                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  {tab === "forms" && (
                    <>
                      {target && (
                        <Button asChild size="sm">
                          <a href={target} target="_blank" rel="noopener noreferrer">
                            <ExternalLinkIcon className="size-3.5" />
                            Abrir
                          </a>
                        </Button>
                      )}
                      <Button asChild size="sm" variant="outline">
                        <a href={`/api/applications/${a.id}/cv`} target="_blank" rel="noopener noreferrer">
                          <FileTextIcon className="size-3.5" />
                          CV
                        </a>
                      </Button>
                      <Button size="sm" variant="outline" disabled={busy === a.id} onClick={() => setStatus(a, "applied")}>
                        <CheckIcon className="size-3.5" />
                        Já apliquei
                      </Button>
                      <Button size="icon-sm" variant="ghost" aria-label="Dispensar" disabled={busy === a.id} onClick={() => setStatus(a, "dismissed")}>
                        <XIcon />
                      </Button>
                    </>
                  )}
                  {tab === "email" && (
                    <>
                      <Button size="sm" disabled={busy === a.id} onClick={() => setConfirmSend(a)}>
                        <MailIcon className="size-3.5" />
                        Revisar e enviar
                      </Button>
                      <Button size="icon-sm" variant="ghost" aria-label="Dispensar" disabled={busy === a.id} onClick={() => setStatus(a, "dismissed")}>
                        <XIcon />
                      </Button>
                    </>
                  )}
                  {tab === "closed" && a.status === "dismissed" && (
                    <Button size="sm" variant="ghost" disabled={busy === a.id} onClick={() => setStatus(a, "to_apply")}>
                      Voltar para a lista
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {selected && (
        <DetailDialog
          app={selected}
          today={today}
          onClose={() => setSelected(null)}
          onChange={replace}
          onDelete={(id) => {
            setItems((prev) => prev.filter((a) => a.id !== id));
            setSelected(null);
          }}
        />
      )}

      {confirmSend && (
        <SendDialog
          app={confirmSend}
          onClose={() => setConfirmSend(null)}
          onSent={(a) => {
            replace(a);
            setConfirmSend(null);
          }}
        />
      )}

      {creating && (
        <CreateDialog
          onClose={() => setCreating(false)}
          onCreated={(a) => {
            replace(a);
            setCreating(false);
            setTab(tabOf(a));
          }}
        />
      )}
    </div>
  );
}

// ── Detalhe: status, etapa, notas e linha do tempo ─────────────────────────

function DetailDialog({
  app,
  today,
  onClose,
  onChange,
  onDelete,
}: {
  app: ApplicationDTO;
  today: string;
  onClose: () => void;
  onChange: (a: ApplicationDTO) => void;
  onDelete: (id: string) => void;
}) {
  const [notes, setNotes] = useState(app.notes ?? "");
  const [deadline, setDeadline] = useState(app.deadline ?? "");
  const [kind, setKind] = useState<EventKind>("reply");
  const [evText, setEvText] = useState("");
  const [evStage, setEvStage] = useState("");
  const [evContact, setEvContact] = useState("");
  const [evDate, setEvDate] = useState(today);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(patch: Record<string, unknown>) {
    setSaving(true);
    setError(null);
    try {
      onChange(await api<ApplicationDTO>(`/api/applications/${app.id}`, { method: "PATCH", body: JSON.stringify(patch) }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro.");
    } finally {
      setSaving(false);
    }
  }

  async function addEvent() {
    setSaving(true);
    setError(null);
    try {
      const updated = await api<ApplicationDTO>(`/api/applications/${app.id}/events`, {
        method: "POST",
        body: JSON.stringify({ kind, body: evText, stage: evStage, contact: evContact, at: evDate }),
      });
      onChange(updated);
      setEvText("");
      setEvStage("");
      setEvContact("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro.");
    } finally {
      setSaving(false);
    }
  }

  async function removeEvent(eventId: string) {
    if (!confirm("Apagar esta anotação?")) return;
    try {
      await api(`/api/applications/${app.id}/events/${eventId}`, { method: "DELETE" });
      onChange({ ...app, events: app.events?.filter((e) => e.id !== eventId) });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro.");
    }
  }

  async function remove() {
    if (!confirm(`Apagar a candidatura da ${app.company}? A linha do tempo vai junto.`)) return;
    try {
      await api(`/api/applications/${app.id}`, { method: "DELETE" });
      onDelete(app.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro.");
    }
  }

  const events = [...(app.events ?? [])].reverse();

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {app.company} · {app.role}
          </DialogTitle>
          <DialogDescription>
            {[app.location, app.salary, app.applyMethod === "email" ? "por email" : "por formulário"].filter(Boolean).join(" · ")}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap gap-1.5">
          {app.jobUrl && (
            <Button asChild size="sm" variant="outline">
              <a href={app.jobUrl} target="_blank" rel="noopener noreferrer">
                <ExternalLinkIcon className="size-3.5" />
                Anúncio
              </a>
            </Button>
          )}
          {app.applyMethod === "form" && app.applyTo && app.applyTo !== app.jobUrl && (
            <Button asChild size="sm" variant="outline">
              <a href={app.applyTo} target="_blank" rel="noopener noreferrer">
                <ExternalLinkIcon className="size-3.5" />
                Formulário
              </a>
            </Button>
          )}
          <Button asChild size="sm" variant="outline">
            <a href={`/api/applications/${app.id}/cv`} target="_blank" rel="noopener noreferrer">
              <FileTextIcon className="size-3.5" />
              CV {app.cvVariant ? "ajustado" : "padrão"}
            </a>
          </Button>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            Status
            <Select value={app.status} onValueChange={(v) => save({ status: v })} disabled={saving}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {APPLICATION_STATUSES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {STATUS_LABELS[s]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            Prazo para aplicar
            <Input type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} onBlur={() => deadline !== (app.deadline ?? "") && save({ deadline })} />
          </label>
        </div>
        {app.stage && (
          <p className="text-sm">
            <span className="text-muted-foreground">Etapa atual: </span>
            {app.stage}
          </p>
        )}

        <section className="flex flex-col gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-[0.12em]">Andamento</h2>
          <div className="grid gap-2 border border-border p-2 sm:grid-cols-2">
            <Select value={kind} onValueChange={(v) => setKind(v as EventKind)}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {EVENT_KINDS.filter((k) => k !== "applied").map((k) => (
                  <SelectItem key={k} value={k}>
                    {EVENT_LABELS[k]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input type="date" value={evDate} onChange={(e) => setEvDate(e.target.value)} aria-label="Data" />
            <Input placeholder="Etapa (ex.: Entrevista técnica)" value={evStage} onChange={(e) => setEvStage(e.target.value)} />
            <Input placeholder="Contato (nome, cargo)" value={evContact} onChange={(e) => setEvContact(e.target.value)} />
            <Textarea
              className="sm:col-span-2"
              rows={2}
              placeholder="O que aconteceu? Ex.: recrutadora chamou para entrevista com o tech lead na quinta"
              value={evText}
              onChange={(e) => setEvText(e.target.value)}
            />
            <Button size="sm" className="sm:col-span-2" disabled={saving || (!evText.trim() && !evStage.trim())} onClick={addEvent}>
              <CalendarClockIcon className="size-3.5" />
              Anotar
            </Button>
          </div>
          {events.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nada anotado ainda.</p>
          ) : (
            <ol className="flex flex-col gap-2">
              {events.map((e) => (
                <li key={e.id} className="group flex gap-2 text-sm">
                  <span className="w-20 shrink-0 text-xs text-muted-foreground tabular-nums">{fmtWhen(e.at)}</span>
                  <div className="min-w-0 flex-1">
                    <div className="font-medium">
                      {EVENT_LABELS[e.kind]}
                      {e.stage && <span className="font-normal text-muted-foreground"> · {e.stage}</span>}
                      {e.via === "agent" && <BotIcon aria-label="Anotado pelo Claude" className="ml-1 inline size-3 text-muted-foreground" />}
                    </div>
                    {e.contact && <div className="text-xs text-muted-foreground">{e.contact}</div>}
                    {e.body && <p className="whitespace-pre-wrap">{e.body}</p>}
                  </div>
                  <Button size="icon-xs" variant="ghost" aria-label="Apagar anotação" className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100" onClick={() => removeEvent(e.id)}>
                    <Trash2Icon />
                  </Button>
                </li>
              ))}
            </ol>
          )}
        </section>

        <section className="flex flex-col gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-[0.12em]">Notas e preparação</h2>
          <Textarea
            rows={5}
            placeholder="Sobre a empresa, perguntas para a entrevista, o que estudar, respostas do formulário…"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            onBlur={() => notes !== (app.notes ?? "") && save({ notes })}
          />
        </section>

        {app.applyMethod === "email" && (app.emailSubject || app.emailBody) && (
          <section className="flex flex-col gap-1 text-sm">
            <h2 className="text-xs font-semibold uppercase tracking-[0.12em]">Email</h2>
            <p>
              <span className="text-muted-foreground">Para: </span>
              {app.applyTo}
            </p>
            <p>
              <span className="text-muted-foreground">Assunto: </span>
              {app.emailSubject}
            </p>
            <p className="whitespace-pre-wrap border-l-2 border-border pl-3">{app.emailBody}</p>
          </section>
        )}

        {error && <p className="text-sm text-destructive">{error}</p>}

        <DialogFooter className="sm:justify-between">
          <Button size="sm" variant="ghost" className="text-destructive" onClick={remove}>
            <Trash2Icon className="size-3.5" />
            Apagar
          </Button>
          <Button size="sm" variant="outline" onClick={onClose}>
            Fechar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Envio por email: mostra tudo antes, o clique é o ok ─────────────────────

function SendDialog({ app, onClose, onSent }: { app: ApplicationDTO; onClose: () => void; onSent: (a: ApplicationDTO) => void }) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = !!(app.applyTo && app.emailSubject && app.emailBody);

  async function send() {
    setSending(true);
    setError(null);
    try {
      onSent(await api<ApplicationDTO>(`/api/applications/${app.id}/send`, { method: "POST" }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro.");
    } finally {
      setSending(false);
    }
  }

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Enviar para {app.company}?</DialogTitle>
          <DialogDescription>Sai de {app.cvLocale === "en" ? "hi@lfng.dev" : "ola@lfng.dev"} com o CV {app.cvVariant ? "ajustado para esta vaga" : "padrão"} anexado.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-1 text-sm">
          <p>
            <span className="text-muted-foreground">Para: </span>
            {app.applyTo ?? "—"}
          </p>
          <p>
            <span className="text-muted-foreground">Assunto: </span>
            {app.emailSubject ?? "—"}
          </p>
          <p className="whitespace-pre-wrap border-l-2 border-border pl-3">{app.emailBody ?? "—"}</p>
          <a href={`/api/applications/${app.id}/cv`} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex items-center gap-1 text-xs underline underline-offset-2">
            <FileTextIcon className="size-3" />
            Ver o CV que vai anexado
          </a>
        </div>
        {!ready && <p className="text-sm text-destructive">Falta destino, assunto ou corpo. Peça ao Claude para completar.</p>}
        {error && <p className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button size="sm" variant="outline" onClick={onClose}>
            Agora não
          </Button>
          <Button size="sm" disabled={!ready || sending} onClick={send}>
            <SendIcon className="size-3.5" />
            {sending ? "Enviando…" : `Enviar para ${app.applyTo ?? ""}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Adicionar à mão (vaga achada fora do Claude) ────────────────────────────

function CreateDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (a: ApplicationDTO) => void }) {
  const [f, setF] = useState({ company: "", role: "", applyMethod: "form", applyTo: "", jobUrl: "", deadline: "", location: "", status: "to_apply" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: ChangeEvent<HTMLInputElement>) => setF((p) => ({ ...p, [k]: e.target.value }));

  async function create() {
    setSaving(true);
    setError(null);
    try {
      onCreated(await api<ApplicationDTO>("/api/applications", { method: "POST", body: JSON.stringify(f) }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Adicionar candidatura</DialogTitle>
          <DialogDescription>Uma vaga que você achou ou em que já se candidatou.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          <Input placeholder="Empresa" value={f.company} onChange={set("company")} />
          <Input placeholder="Vaga" value={f.role} onChange={set("role")} />
          <Input placeholder="Link do anúncio" value={f.jobUrl} onChange={set("jobUrl")} />
          <div className="grid grid-cols-2 gap-2">
            <Select value={f.applyMethod} onValueChange={(v) => setF((p) => ({ ...p, applyMethod: v }))}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="form">Formulário</SelectItem>
                <SelectItem value="email">Email</SelectItem>
              </SelectContent>
            </Select>
            <Select value={f.status} onValueChange={(v) => setF((p) => ({ ...p, status: v }))}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="to_apply">Ainda vou aplicar</SelectItem>
                <SelectItem value="applied">Já apliquei</SelectItem>
                <SelectItem value="in_process">Em processo</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <Input
            placeholder={f.applyMethod === "email" ? "Email para enviar o CV" : "Link do formulário (se diferente do anúncio)"}
            value={f.applyTo}
            onChange={set("applyTo")}
          />
          <div className="grid grid-cols-2 gap-2">
            <Input placeholder="Local / contrato" value={f.location} onChange={set("location")} />
            <Input type="date" aria-label="Prazo" value={f.deadline} onChange={set("deadline")} />
          </div>
        </div>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button size="sm" variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button size="sm" disabled={saving || !f.company.trim() || !f.role.trim()} onClick={create}>
            Adicionar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
