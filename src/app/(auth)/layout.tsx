import { Brand } from "@/components/layout/brand";
import { LegalLinks } from "@/features/legal/legal-page";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col px-4 py-4 sm:justify-center">
      <div className="mb-4 flex justify-center">
        <Brand />
      </div>
      <main id="content">{children}</main>
      <LegalLinks className="mt-6 flex justify-center" />
    </div>
  );
}
