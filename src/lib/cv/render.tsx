// Gera o PDF do CV (padrão ou ajustado para uma vaga) em memória.
import { renderToBuffer } from "@react-pdf/renderer";
import { CvDocument } from "@/app/[locale]/api/cv/cv-document";
import type { CvVariant } from "@/lib/applications/model";
import { cvFilename } from "@/lib/constants";

export async function renderCv(locale: "pt-BR" | "en", variant?: CvVariant | null): Promise<Buffer> {
  const buffer = await renderToBuffer(<CvDocument locale={locale} variant={variant ?? undefined} />);
  return Buffer.from(buffer);
}

/** Nome do arquivo: o mesmo do CV padrão, com a empresa no fim quando é ajustado. */
export function cvFileFor(locale: "pt-BR" | "en", company?: string | null): string {
  const base = cvFilename(locale).replace(/\.pdf$/, "");
  const slug = company
    ?.normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return slug ? `${base}_${slug}.pdf` : `${base}.pdf`;
}
