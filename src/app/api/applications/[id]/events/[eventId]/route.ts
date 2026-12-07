import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/auth";
import { deleteApplicationEvent } from "@/lib/applications/service";

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string; eventId: string }> }) {
  if (!(await isAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id, eventId } = await params;
  const result = await deleteApplicationEvent(id, eventId);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ data: result.value });
}
