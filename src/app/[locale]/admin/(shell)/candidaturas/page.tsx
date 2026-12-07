import type { Metadata } from "next";
import { listApplications } from "@/lib/applications/service";
import { todayKey } from "@/lib/tasks/model";
import { ApplicationsView } from "./_components/applications-view";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Candidaturas" };

export default async function ApplicationsPage({ searchParams }: { searchParams: Promise<{ aba?: string }> }) {
  const [{ aba }, items] = await Promise.all([searchParams, listApplications({ limit: 500 })]);
  return <ApplicationsView initial={items} today={todayKey()} initialTab={aba} />;
}
