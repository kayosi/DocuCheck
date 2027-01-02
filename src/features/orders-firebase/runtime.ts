import "server-only";

import { store } from "@/lib/firebase/admin";
import { cloudObjectStore } from "@/lib/firebase/object-store";

import type { Deps as DocumentDeps } from "../documents-firebase/service";
import type { Deps as OrderDeps } from "./engine";
import type { ReportDeps } from "./reports";

/** The real Firestore store and Cloud Storage behind the order flow. */
export const orderDeps = (): OrderDeps => ({ store: store(), now: () => new Date() });
export const reportDeps = (): ReportDeps => ({ store: store(), objects: cloudObjectStore(), now: () => new Date() });
export const documentDeps = (): DocumentDeps => ({ store: store(), objects: cloudObjectStore(), now: () => new Date() });
