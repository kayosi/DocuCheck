import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import type { Viewer } from "@/features/auth/session";

import { ChangePasswordForm, SignOutOtherDevicesForm } from "./password-forms";
import { ProfileForm } from "./profile-form";

export function AccountView({
  viewer,
  children,
}: {
  viewer: Viewer;
  /** Extra cards for one role. */
  children?: React.ReactNode;
}) {
  return (
    <div className="space-y-6">
      <PageHeader title="Account" description={`Signed in as ${viewer.email || viewer.signInPhone}`} />
      <Card>
        <CardHeader title="Your details" />
        <CardBody>
          <ProfileForm fullName={viewer.fullName} phone={viewer.phone} />
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Password" />
        <CardBody>
          <ChangePasswordForm />
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Signed-in devices" />
        <CardBody>
          <SignOutOtherDevicesForm />
        </CardBody>
      </Card>
      {children}
    </div>
  );
}
