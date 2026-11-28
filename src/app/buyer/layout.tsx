import { AppShell } from "@/components/layout/app-shell";
import { requireRole } from "@/features/auth/session";

export default async function BuyerLayout({ children }: LayoutProps<"/buyer">) {
  const viewer = await requireRole("buyer");
  return <AppShell viewer={viewer}>{children}</AppShell>;
}
