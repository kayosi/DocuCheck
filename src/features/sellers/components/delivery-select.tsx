import { SelectField } from "@/components/ui/field";
import { formatMinutes } from "@/lib/dates";

import { DELIVERY_OPTIONS } from "../rules";

export function DeliverySelect({ value, errors }: { value?: string; errors?: string[] }) {
  // A time set outside this list stays selectable.
  const options = [...new Set<number>([...DELIVERY_OPTIONS, ...(value ? [Number(value)] : [])])]
    .filter((minutes) => Number.isInteger(minutes) && minutes > 0)
    .sort((a, b) => a - b);
  return (
    <SelectField
      // Remounts after a submission, so the form reset keeps the chosen value.
      key={value ?? ""}
      label="Delivery time"
      name="deliveryMinutes"
      required
      defaultValue={value ?? ""}
      hint="How long you usually need to upload the reports after booking."
      errors={errors}
    >
      <option value="" disabled>
        Choose a time
      </option>
      {options.map((minutes) => (
        <option key={minutes} value={minutes}>
          {formatMinutes(minutes)}
        </option>
      ))}
    </SelectField>
  );
}
