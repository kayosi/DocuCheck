import "server-only";

import { backend } from "@/lib/backend";
import { publicEnv } from "@/lib/env/public";

/** The key the browser sends with an upload. Cloud Storage uploads use signed links and need none. */
export function uploadApiKey(): string {
  return backend() === "firebase" ? "" : publicEnv().NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
}
