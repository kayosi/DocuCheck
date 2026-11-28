"use client";

import { useSyncExternalStore } from "react";

const never = () => () => {};

/** False in the server-rendered page, true once the page responds to input. */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    never,
    () => true,
    () => false,
  );
}
