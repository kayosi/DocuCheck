import type { StatusPresentation } from "@/components/ui/status-badge";

import type { ScanStatus } from "./scanner";

export const SCAN_STATUS: Record<ScanStatus, StatusPresentation> = {
  pending: { label: "Waiting for security scan", tone: "warning" },
  clean: { label: "Security scan passed", tone: "success" },
  infected: { label: "Failed security scan", tone: "danger" },
  failed: { label: "Security scan not completed", tone: "warning" },
};
