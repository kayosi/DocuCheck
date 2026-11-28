import { AppShell } from "@/components/layout/app-shell";
import { requireRole } from "@/features/auth/session";

export default async function AdminLayout({ children }: LayoutProps<"/admin">) {
  const viewer = await requireRole("admin");
  return <AppShell viewer={viewer}>{children}</AppShell>;
}
