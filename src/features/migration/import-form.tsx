"use client";

import { useState } from "react";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

type Result = { dryRun: boolean; counts: Record<string, number>; skipped: string[]; blockers: string[]; error?: string };

/** Sends the chosen export file to the import endpoint. The first press only checks; nothing is written. */
export function ImportForm() {
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function send(apply: boolean) {
    if (!file) return;
    setBusy(true);
    setProblem(null);
    try {
      const response = await fetch(`/api/admin/migration${apply ? "?apply=1" : ""}`, { method: "POST", headers: { "content-type": "application/json" }, body: await file.text() });
      const body = (await response.json()) as Result;
      if (!response.ok) {
        setResult(null);
        setProblem(body.error ?? "The import failed.");
      } else setResult(body);
    } catch {
      setProblem("The file could not be sent. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <input type="file" accept="application/json,.json" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setResult(null); }} className="block w-full text-sm" aria-label="Export file" />
      <div className="flex flex-wrap gap-3">
        <Button type="button" disabled={!file || busy} onClick={() => void send(false)}>Check the file</Button>
        <Button type="button" variant="secondary" disabled={!file || busy || !result || !result.dryRun || result.blockers.length > 0} onClick={() => void send(true)}>
          Import now
        </Button>
      </div>
      {problem ? <Alert tone="danger">{problem}</Alert> : null}
      {result?.blockers.length ? <Alert tone="warning">Finish these on the old site first: {result.blockers.join("; ")}.</Alert> : null}
      {result ? (
        <div className="rounded-lg border border-neutral-200 p-4 text-sm">
          <p className="font-medium">{result.dryRun ? "Checked. Nothing has been written yet." : "Import finished."}</p>
          <ul className="mt-2 space-y-1">
            {Object.entries(result.counts).map(([k, v]) => (<li key={k}>{k.replaceAll("_", " ")}: {v}</li>))}
          </ul>
          {result.skipped.length ? <p className="mt-3">Skipped: {result.skipped.join("; ")}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
