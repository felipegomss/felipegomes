import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/auth";
import { createApplication, listApplications } from "@/lib/applications/service";

export async function GET(request: Request) {
  if (!(await isAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const url = new URL(request.url);
  const data = await listApplications({
    status: url.searchParams.getAll("status"),
    method: url.searchParams.get("method"),
    q: url.searchParams.get("q"),
  });
  return NextResponse.json({ data });
}

/** Campos: company, role, applyMethod (email|form), applyTo, jobUrl, location, salary, deadline, notes… */
export async function POST(request: Request) {
  if (!(await isAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: "Body inválido." }, { status: 400 });
  const result = await createApplication(body, { allowDuplicate: body.allowDuplicate === true });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ data: result.value }, { status: 201 });
}
