"use client";

import { useState } from "react";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { SelectField, TextAreaField, TextField } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { DataTable } from "@/components/ui/table";
import { CLAIM_STATUS } from "@/features/claims/status";
import { ORDER_STATUS } from "@/features/orders/status";

const SAMPLE_ROWS = Object.entries(ORDER_STATUS).map(([key, status], index) => ({
  key,
  reference: `SAMPLE-${index + 1}`,
  status,
}));

const SWATCHES = [
  ["Canvas", "bg-canvas"],
  ["Surface", "bg-surface"],
  ["Ink", "bg-ink"],
  ["Brand", "bg-brand"],
  ["Marker", "bg-marker"],
  ["Danger", "bg-danger"],
] as const;

export function DesignSystemGallery() {
  const [open, setOpen] = useState(false);

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader title="Colour and type" />
        <CardBody>
          <ul className="grid grid-cols-3 gap-3 sm:grid-cols-6">
            {SWATCHES.map(([name, className]) => (
              <li key={name} className="text-sm">
                <span className={`block h-14 rounded-control border border-line ${className}`} />
                {name}
              </li>
            ))}
          </ul>
          <p className="mt-5 font-serif text-3xl font-semibold">Source Serif for headings</p>
          <p className="mt-1">Public Sans for body text, controls and tables.</p>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Buttons, badges and messages" />
        <CardBody className="space-y-4">
          <div className="flex flex-wrap gap-3">
            <Button>Primary</Button>
            <Button variant="secondary">Secondary</Button>
            <Button variant="ghost">Ghost</Button>
            <Button variant="danger">Danger</Button>
            <Button disabled>Disabled</Button>
            <Button variant="secondary" onClick={() => setOpen(true)}>
              Open dialog
            </Button>
          </div>
          <div className="flex flex-wrap gap-2">
            {Object.entries({ ...ORDER_STATUS, ...CLAIM_STATUS }).map(([key, status]) => (
              <StatusBadge key={key} status={status} />
            ))}
          </div>
          <Alert tone="info">An informational message.</Alert>
          <Alert tone="success">A success message.</Alert>
          <Alert tone="warning">A warning message.</Alert>
          <Alert tone="danger">An error message.</Alert>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Forms" />
        <CardBody className="grid gap-4 sm:grid-cols-2">
          <TextField label="Text field" hint="A short hint." />
          <TextField label="Field with an error" errors={["Enter a value"]} />
          <SelectField label="Select field">
            <option>First option</option>
            <option>Second option</option>
          </SelectField>
          <TextAreaField label="Text area" rows={3} />
        </CardBody>
      </Card>

      <Card className="overflow-hidden">
        <CardHeader title="Table" />
        <DataTable
          caption="Sample rows"
          rows={SAMPLE_ROWS}
          rowKey={(row) => row.key}
          empty={<EmptyState title="No rows" description="Nothing to show." />}
          columns={[
            { header: "Reference", cell: (row) => row.reference },
            { header: "Status", cell: (row) => <StatusBadge status={row.status} /> },
          ]}
        />
      </Card>

      <Card>
        <CardHeader title="Loading and empty states" />
        <CardBody>
          <Skeleton className="h-10 w-full" />
          <EmptyState title="Nothing here yet" description="Explain what will appear and when." />
        </CardBody>
      </Card>

      <Dialog title="Dialog title" open={open} onClose={() => setOpen(false)}>
        <p>Dialogs close with Escape, the close button or a click outside.</p>
        <Button className="mt-5" onClick={() => setOpen(false)}>
          Done
        </Button>
      </Dialog>
    </div>
  );
}
