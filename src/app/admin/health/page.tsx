import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { AutoRefresh } from "@/components/ui/auto-refresh";
import { Card, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { SummaryStrip } from "@/components/ui/summary-strip";
import { DataTable } from "@/components/ui/table";
import { requireRole } from "@/features/auth/session";
import { JOB_LABELS } from "@/features/ops/labels";
import { getSystemHealth } from "@/features/ops/queries";
import { formatDateTime } from "@/lib/dates";
import { backend } from "@/lib/backend";
import { checkStorage } from "@/lib/storage";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "System health" };

export default async function AdminHealthPage() {
  await requireRole("admin");
  const health = await getSystemHealth();
  // A storage check that cannot run is shown as a problem, not as a crash.
  const firebase = backend() === "firebase";
  const storage = await (firebase ? import("@/lib/firebase/object-store").then((m) => m.checkCloudStorage()) : checkStorage()).catch(() => null);
  const storageProblems = storage?.filter((b) => b.problem) ?? [];
  const keyIsWrong = storageProblems.some((b) => b.problem === "bad_key");
  const stale = health.jobs.filter((j) => j.stale);

  return (
    <div className="space-y-6">
      <AutoRefresh seconds={60} />
      <PageHeader
        title="System health"
        description="The scheduled jobs run about once a minute without anyone logged in. If they stop, orders stop moving."
      />
      {stale.length > 0 ? (
        <Alert tone="danger" title="Scheduled jobs are not running">
          {stale.map((j) => JOB_LABELS[j.job] ?? j.job).join("; ")}. Check that your scheduler is
          calling /api/jobs/run, using the CRON_SECRET (see docs/AUTOMATION.md).
        </Alert>
      ) : (
        <Alert tone="success" title="Scheduled jobs are running">
          Every scheduled job has run within the last 10 minutes.
        </Alert>
      )}

      {storage === null || storageProblems.length > 0 ? (
        <Alert tone="danger" title="File storage has a problem">
          {firebase
            ? storageProblems.some((b) => b.problem === "cannot_sign")
              ? "The server cannot make secure file links. Give the App Hosting service account the Service Account Token Creator role on itself (see FIREBASE_STEP_BY_STEP.md)."
              : storageProblems.some((b) => b.problem === "missing_bucket")
                ? "The Cloud Storage bucket does not exist. Check FIREBASE_STORAGE_BUCKET and that Cloud Storage is switched on in the Firebase console."
                : storageProblems.some((b) => b.problem === "public_bucket")
                  ? "The Cloud Storage bucket is public. Remove allUsers access in the Google Cloud console."
                  : keyIsWrong
                    ? "The server was refused by Cloud Storage. Check the backend's service account permissions."
                    : "Cloud Storage could not be reached."
            : keyIsWrong
            ? "The server was refused by storage. SUPABASE_SECRET_KEY on your host is probably wrong. Copy the secret key from Supabase under Project Settings, API Keys, and save it on the host."
            : storageProblems.some((b) => b.problem === "missing_bucket")
              ? `These storage buckets are missing: ${storageProblems.filter((b) => b.problem === "missing_bucket").map((b) => b.bucket).join(", ")}. Uploading a file recreates a missing bucket, or run the storage migrations.`
              : storageProblems.some((b) => b.problem === "public_bucket")
                ? "A storage bucket is public. Make it private in Supabase under Storage."
                : "Storage could not be reached. Check NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY on your host."}
        </Alert>
      ) : (
        <Alert tone="success" title="File storage is working">
          {firebase ? "The Cloud Storage bucket is present, private and able to sign links." : `All ${storage.length} private buckets are present and private.`}
        </Alert>
      )}

      <SummaryStrip
        items={[
          { label: "Queued email", value: health.queued_email },
          { label: "Queued Telegram", value: health.queued_telegram },
          { label: "Messages failed (24 h)", value: health.failed_messages_24h },
          { label: "Oldest waiting message", value: `${health.oldest_queued_minutes} min` },
          { label: "Open system cases", value: health.open_system_cases },
          { label: "Files awaiting a security scan", value: health.documents_awaiting_scan },
          { label: "Payments needing a decision", value: health.payments_needing_decision },
          { label: "Booking", value: health.booking_open ? "Open" : "Paused" },
        ]}
      />

      <Card className="overflow-hidden">
        <CardHeader title="Scheduled jobs" description="A job is overdue if it has not run for 10 minutes." />
        <DataTable
          caption="Scheduled jobs"
          rows={health.jobs}
          rowKey={(j) => j.job}
          empty={<EmptyState title="No jobs" description="No scheduled jobs are defined." />}
          columns={[
            { header: "Job", cell: (j) => JOB_LABELS[j.job] ?? j.job },
            { header: "Last run (EAT)", nowrap: true, cell: (j) => (j.ran_at ? formatDateTime(j.ran_at) : "Never") },
            {
              header: "State",
              cell: (j) =>
                j.stale ? (
                  <Badge tone="danger">Not running</Badge>
                ) : j.failures > 0 ? (
                  <Badge tone="warning">Last run had failures</Badge>
                ) : (
                  <Badge tone="success">Healthy</Badge>
                ),
            },
          ]}
        />
      </Card>

      <Card className="overflow-hidden">
        <CardHeader title="Failed runs (24 hours)" description="Failed items are retried on the next run." />
        <DataTable
          caption="Failed job runs"
          rows={health.failed_runs}
          rowKey={(r) => `${r.job}-${r.finished_at}`}
          empty={<EmptyState title="No failures" description="Every job run in the last 24 hours succeeded." />}
          columns={[
            { header: "When (EAT)", nowrap: true, cell: (r) => formatDateTime(r.finished_at) },
            { header: "Job", cell: (r) => JOB_LABELS[r.job] ?? r.job },
            { header: "What happened", cell: (r) => r.error ?? "Failed" },
          ]}
        />
      </Card>
    </div>
  );
}
