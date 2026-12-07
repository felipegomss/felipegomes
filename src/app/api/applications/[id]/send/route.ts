import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/auth";
import { getApplication, markApplicationSent } from "@/lib/applications/service";
import { sendOutreach } from "@/lib/email/outreach";

/**
 * Envia a candidatura por email com o rascunho guardado (destino, assunto,
 * corpo) e o CV ajustado. Só pelo botão da tela, que mostra o rascunho
 * inteiro antes: o clique é a aprovação.
 */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await isAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const app = await getApplication(id);
  if (!app) return NextResponse.json({ error: "Não encontrada." }, { status: 404 });
  if (app.applyMethod !== "email") return NextResponse.json({ error: "Esta candidatura é por formulário." }, { status: 400 });
  if (app.status !== "to_apply") return NextResponse.json({ error: "Já enviada." }, { status: 409 });
  if (!app.applyTo || !app.emailSubject || !app.emailBody)
    return NextResponse.json({ error: "Falta destino, assunto ou corpo do email." }, { status: 400 });

  const sent = await sendOutreach({
    to: [app.applyTo],
    subject: app.emailSubject,
    body: app.emailBody,
    locale: app.cvLocale,
    attachCv: true,
    cvVariant: app.cvVariant,
    cvCompany: app.company,
  });
  if (!sent.ok) return NextResponse.json({ error: sent.error }, { status: 502 });
  const marked = await markApplicationSent(app.id, sent.id);
  return NextResponse.json({ data: marked.ok ? marked.value : app, emailId: sent.id });
}
