import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import type { Viewer } from "@/features/auth/session";

import { ProfileForm } from "./profile-form";

export function AccountView({ viewer }: { viewer: Viewer }) {
  return (
    <>
      <PageHeader title="Account" description={`Signed in as ${viewer.email}`} />
      <Card>
        <CardHeader title="Your details" />
        <CardBody>
          <ProfileForm fullName={viewer.fullName} phone={viewer.phone} />
        </CardBody>
      </Card>
    </>
  );
}
