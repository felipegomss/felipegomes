import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/auth";
import { addApplicationEvent } from "@/lib/applications/service";

/** Anota um acontecimento: { kind, body, stage, contact, at, status }. Devolve a candidatura com a linha do tempo. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await isAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: "Body inválido." }, { status: 400 });
  const result = await addApplicationEvent(id, body);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ data: result.value }, { status: 201 });
}
