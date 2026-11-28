import "server-only";

import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

import { publicEnv } from "@/lib/env/public";

import { sessionCookieOptions } from "./cookie-options";
import type { Database } from "./database.types";

/**
 * Supabase client acting as the signed-in user. Row level security applies.
 * Create one per request; never share it.
 */
export async function createSupabaseServerClient() {
  // cookies() comes first: it marks the page as per-request, so a build never
  // needs real settings.
  const cookieStore = await cookies();
  const env = publicEnv();

  return createServerClient<Database>(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      cookieOptions: sessionCookieOptions(),
      cookies: {
        getAll: () => cookieStore.getAll(),
        setAll: (cookiesToSet) => {
          try {
            for (const { name, value, options } of cookiesToSet) {
              cookieStore.set(name, value, options);
            }
          } catch {
            // Server Components cannot write cookies. src/proxy.ts refreshes
            // the session before they render, so nothing is lost.
          }
        },
      },
    },
  );
}
