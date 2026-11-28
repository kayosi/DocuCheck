import { DetailList } from "@/components/ui/detail-list";
import { formatDateTime, formatMinutes } from "@/lib/dates";

type Application = {
  created_at: string;
  experience: string;
  tools_description: string;
  phone: string;
  telegram_username: string | null;
  delivery_minutes: number | null;
};

/** What an applicant submitted, for the applicant and the reviewer. */
export function ApplicationDetails({
  application,
  extra = [],
}: {
  application: Application;
  extra?: { label: string; value: React.ReactNode }[];
}) {
  return (
    <DetailList
      items={[
        ...extra,
        { label: "Sent (EAT)", value: formatDateTime(application.created_at) },
        { label: "Experience", value: application.experience },
        { label: "Checking tools", value: application.tools_description },
        { label: "Phone on application", value: application.phone },
        {
          label: "Telegram",
          value: application.telegram_username
            ? `@${application.telegram_username}`
            : "Not given",
        },
        {
          label: "Delivery time",
          value: application.delivery_minutes
            ? formatMinutes(application.delivery_minutes)
            : "Not given",
        },
      ]}
    />
  );
}
