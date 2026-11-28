import { AppShell } from "@/components/layout/app-shell";
import { requireRole } from "@/features/auth/session";

export default async function SellerLayout({ children }: LayoutProps<"/seller">) {
  const viewer = await requireRole("seller");
  return <AppShell viewer={viewer}>{children}</AppShell>;
}
