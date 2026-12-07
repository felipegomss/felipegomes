import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/auth";
import { getApplication } from "@/lib/applications/service";
import { cvFileFor, renderCv } from "@/lib/cv/render";

/** PDF do CV ajustado para a candidatura (ou o padrão, se ela não tiver ajustes). */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await isAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const app = await getApplication(id);
  if (!app) return NextResponse.json({ error: "Não encontrada." }, { status: 404 });
  const pdf = await renderCv(app.cvLocale, app.cvVariant);
  const filename = cvFileFor(app.cvLocale, app.cvVariant ? app.company : null);
  return new NextResponse(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${filename}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
