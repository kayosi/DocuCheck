import "server-only";


// Every query runs as the signed-in user, so row level security limits a
// non-administrator to their own records.

async function fb() {
  const [core, runtime] = await Promise.all([import("../sellers-firebase/core"), import("../orders-firebase/runtime")]);
  return { core, store: runtime.orderDeps().store };
}

export async function getSellerProfile(sellerId: string): Promise<{ status: "suspended" | "active"; delivery_minutes: number | null; suspension_reason: string | null; suspended_at: string | null; approved_at: string; } | null> {
  const { core, store } = await fb();
  return (await core.sellerProfile(store, sellerId)) as never;
}

export async function getLatestApplication(userId: string): Promise<{ id: string; status: "pending" | "rejected" | "withdrawn" | "approved"; experience: string; tools_description: string; phone: string; telegram_username: string | null; delivery_minutes: number | null; review_note: string | null; reviewed_at: string | null; created_at: string; } | null> {
  const { core, store } = await fb();
  return (await core.latestApplication(store, userId)) as never;
}

export async function getApplication(applicationId: string): Promise<{ id: string; user_id: string; status: "pending" | "rejected" | "withdrawn" | "approved"; experience: string; tools_description: string; phone: string; telegram_username: string | null; delivery_minutes: number | null; review_note: string | null; reviewed_at: string | null; created_at: string; applicant: { full_name: string; status: "suspended" | "active"; role: "buyer" | "seller" | "admin"; created_at: string; }; } | null> {
  const { core, store } = await fb();
  return (await core.getApplication(store, applicationId)) as never;
}

/** Pending applications oldest first (the review queue); others newest first. */
export async function listApplications(queue: "pending" | "closed"): Promise<{ id: string; status: "pending" | "rejected" | "withdrawn" | "approved"; created_at: string; phone: string; applicant: { full_name: string; }; }[]> {
  const { core, store } = await fb();
  return (await core.listApplications(store, queue)) as never;
}

export async function listSellers(): Promise<{ user_id: string; status: "suspended" | "active"; delivery_minutes: number | null; approved_at: string; account: { full_name: string; }; }[]> {
  const { core, store } = await fb();
  return (await core.listSellers(store)) as never;
}

export async function getSellerDetail(sellerId: string): Promise<{ user_id: string; status: "suspended" | "active"; delivery_minutes: number | null; approved_at: string; suspended_at: string | null; suspension_reason: string | null; account: { full_name: string; phone: string | null; status: "suspended" | "active"; }; } | null> {
  const { core, store } = await fb();
  return (await core.sellerDetail(store, sellerId)) as never;
}

export async function listSellerRates(sellerId: string): Promise<{ id: string; service_type_id: string; rate_kes_cents: number; status: "rejected" | "approved" | "proposed" | "superseded"; decision_note: string | null; decided_at: string | null; created_at: string; service: { name: string; }; }[]> {
  const { core, store } = await fb();
  return (await core.sellerRates(store, sellerId)) as never;
}

/** Proposals from approved checkers; applicants' rates wait for their review. */
export async function listPendingRates(): Promise<{ id: string; seller_id: string; rate_kes_cents: number; created_at: string; service: { name: string; }; seller: { full_name: string; role: "buyer" | "seller" | "admin"; }; }[]> {
  const { core, store } = await fb();
  return (await core.listPendingRates(store)) as never;
}

export async function countPendingRates(): Promise<number> {
  const { core, store } = await fb();
  return (await core.countPendingRates(store)) as never;
}

export async function countPendingApplications(): Promise<number> {
  const { core, store } = await fb();
  return (await core.countPendingApplications(store)) as never;
}

/** Orders or credit prevent an account from becoming a checker. */
export async function hasBuyerActivity(userId: string): Promise<boolean> {
  const { core, store } = await fb();
  return (await core.buyerActivity(store, userId)) as never;
}

/** Sign-in email and phone. The database refuses anyone but an administrator. */
export async function getAccountContact(userId: string): Promise<{ email: string | null; phone: string | null; }> {
  const { core, store } = await fb();
  return (await core.accountContact(store, userId)) as never;
}
