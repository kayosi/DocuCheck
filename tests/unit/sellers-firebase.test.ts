import { beforeEach, describe, expect, it } from "vitest";

import * as sf from "@/features/sellers-firebase/core";
import { MemoryStore } from "@/lib/store/memory";

const T0 = new Date("2026-12-26T10:00:00Z");
let clock = T0;
let store: MemoryStore;
let roles: [string, string][] = [];
const deps = () => ({ store, now: () => clock });
const withRole = (fail = false) => ({ ...deps(), setRole: async (uid: string, role: "buyer" | "seller" | "admin") => { if (fail) throw new Error("boom"); roles.push([uid, role]); } });
const hours = (h: number) => { clock = new Date(clock.getTime() + h * 3_600_000); };
const put = (fn: (tx: Parameters<Parameters<MemoryStore["transaction"]>[0]>[0]) => void) => store.transaction(async (tx) => fn(tx));
const apply = (userId = "u1", rates = [{ service_type_id: "t1", rate_kes_cents: 8000 }]) =>
  sf.submitApplication(deps(), { userId, experience: "Five years of checking documents.", toolsDescription: "Licensed tools", phone: "+254700000001", telegramUsername: null, deliveryMinutes: 60, rates });

beforeEach(async () => {
  clock = T0; store = new MemoryStore(); roles = [];
  await put((tx) => {
    tx.create("users/u1", { role: "buyer", status: "active", fullName: "Una Checker", email: "u1@example.com", phone: null, createdAt: T0.toISOString() });
    tx.create("users/u2", { role: "buyer", status: "active", fullName: "Uma Checker", email: "u2@example.com", phone: null, createdAt: T0.toISOString() });
    tx.create("users/a1", { role: "admin", status: "active", fullName: "Admin" });
    tx.create("serviceTypes/t1", { name: "Plagiarism", isActive: true });
    tx.create("serviceTypes/t2", { name: "AI report", isActive: true });
    tx.create("serviceTypes/t3", { name: "Old", isActive: false });
  });
});

describe("applying", () => {
  it("records the application and proposes the rates, and only one at a time", async () => {
    const id = await apply();
    expect(await store.get(`sellerApplications/${id}`)).toMatchObject({ userId: "u1", status: "pending", deliveryMinutes: 60 });
    expect(await store.query({ collection: "sellerRates", where: [["sellerId", "u1"], ["status", "proposed"]] })).toHaveLength(1);
    await expect(apply()).rejects.toThrow(/already have an application/);
    expect((await sf.latestApplication(store, "u1"))).toMatchObject({ id, status: "pending" });
  });
  it("refuses accounts with buyer activity, bad rates and retired check types", async () => {
    await put((tx) => tx.create("orders/o1", { buyerId: "u2", status: "completed" }));
    await expect(apply("u2")).rejects.toThrow(/buyer activity/);
    await expect(apply("u1", [{ service_type_id: "t3", rate_kes_cents: 8000 }])).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(apply("u1", [{ service_type_id: "t1", rate_kes_cents: 50 }])).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(apply("u1", [{ service_type_id: "t1", rate_kes_cents: 8000 }, { service_type_id: "t1", rate_kes_cents: 9000 }])).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(apply("a1")).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await sf.buyerActivity(store, "u2")).toBe(true);
    expect(await sf.buyerActivity(store, "u1")).toBe(false);
  });
  it("allows a withdrawal, then a new application, and limits three in a day", async () => {
    await apply();
    await sf.withdrawApplication(deps(), "u1");
    await expect(sf.withdrawApplication(deps(), "u1")).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await store.query({ collection: "sellerRates", where: [["status", "proposed"]] })).toEqual([]);
    await apply(); await sf.withdrawApplication(deps(), "u1");
    await apply(); await sf.withdrawApplication(deps(), "u1");
    await expect(apply()).rejects.toMatchObject({ code: "RATE_LIMITED" });
    hours(25);
    await apply();
  });
});

describe("review", () => {
  it("approves: makes the checker, moves the role, keeps rates waiting, audits with the checker as subject", async () => {
    const id = await apply();
    const who = await sf.reviewApplication(withRole(), { adminId: "a1", applicationId: id, approve: true });
    expect(who).toBe("u1");
    expect(roles).toEqual([["u1", "seller"]]);
    expect(await store.get("users/u1")).toMatchObject({ role: "seller" });
    expect(await store.get("sellers/u1")).toMatchObject({ status: "active", deliveryMinutes: 60, approvedBy: "a1" });
    expect(await sf.countPendingRates(store)).toBe(1);
    const log = (await store.query({ collection: "auditLogs", where: [["subjectId", "u1"]] }))[0]!.data;
    expect(log).toMatchObject({ action: "seller_application.approved", actorId: "a1" });
    await expect(sf.reviewApplication(withRole(), { adminId: "a1", applicationId: id, approve: true })).rejects.toThrow(/no longer awaiting/);
  });
  it("needs a reason to reject, and rejects the waiting rates", async () => {
    const id = await apply();
    await expect(sf.reviewApplication(withRole(), { adminId: "a1", applicationId: id, approve: false, note: "no" })).rejects.toMatchObject({ code: "VALIDATION" });
    await sf.reviewApplication(withRole(), { adminId: "a1", applicationId: id, approve: false, note: "Not enough experience" });
    expect((await sf.latestApplication(store, "u1"))).toMatchObject({ status: "rejected", review_note: "Not enough experience" });
    expect(await store.query({ collection: "sellerRates", where: [["status", "rejected"]] })).toHaveLength(1);
    expect(roles).toEqual([]);
    await apply();
  });
  it("refuses to approve once the applicant has bought something", async () => {
    const id = await apply();
    await put((tx) => tx.create("creditLedger/c1", { buyerId: "u1", amountKesCents: 100 }));
    await expect(sf.reviewApplication(withRole(), { adminId: "a1", applicationId: id, approve: true })).rejects.toThrow(/buyer activity/);
  });
  it("reports clearly when the sign-in role could not be moved, but the approval stands", async () => {
    const id = await apply();
    await expect(sf.reviewApplication(withRole(true), { adminId: "a1", applicationId: id, approve: true })).rejects.toMatchObject({ code: "UNAVAILABLE" });
    expect(await store.get("sellers/u1")).not.toBeNull();
  });
  it("lists the review queue and the closed ones", async () => {
    const id = await apply();
    await apply("u2");
    expect((await sf.listApplications(store, "pending")).map((a) => a.applicant.full_name)).toEqual(["Una Checker", "Uma Checker"]);
    expect(await sf.countPendingApplications(store)).toBe(2);
    await sf.reviewApplication(withRole(), { adminId: "a1", applicationId: id, approve: true });
    expect((await sf.listApplications(store, "closed")).map((a) => a.status)).toEqual(["approved"]);
    expect((await sf.getApplication(store, id))!.applicant).toMatchObject({ full_name: "Una Checker", role: "seller" });
  });
});

describe("rates, delivery time and suspension", () => {
  let seller = "u1";
  beforeEach(async () => {
    const id = await apply();
    await sf.reviewApplication(withRole(), { adminId: "a1", applicationId: id, approve: true });
    seller = "u1";
  });
  const pending = async () => (await store.query({ collection: "sellerRates", where: [["status", "proposed"]] }))[0]!.path.split("/")[1]!;
  it("approves a proposed rate, superseding the old approved one, and rejects with a reason", async () => {
    await sf.decideRate(deps(), { adminId: "a1", rateId: await pending(), approve: true });
    expect((await sf.sellerRates(store, seller))[0]).toMatchObject({ status: "approved", rate_kes_cents: 8000, service: { name: "Plagiarism" } });
    const second = await sf.proposeRate(deps(), { sellerId: seller, serviceTypeId: "t1", rateKesCents: 9000 });
    await expect(sf.proposeRate(deps(), { sellerId: seller, serviceTypeId: "t1", rateKesCents: 8000 })).rejects.toThrow(/already your approved rate/);
    await sf.decideRate(deps(), { adminId: "a1", rateId: second, approve: true });
    const rows = await sf.sellerRates(store, seller);
    expect(rows.filter((r) => r.status === "approved").map((r) => r.rate_kes_cents)).toEqual([9000]);
    expect(rows.filter((r) => r.status === "superseded")).toHaveLength(1);
    const third = await sf.proposeRate(deps(), { sellerId: seller, serviceTypeId: "t2", rateKesCents: 5000 });
    await expect(sf.decideRate(deps(), { adminId: "a1", rateId: third, approve: false })).rejects.toMatchObject({ code: "VALIDATION" });
    await sf.decideRate(deps(), { adminId: "a1", rateId: third, approve: false, note: "Too high for now" });
    await expect(sf.decideRate(deps(), { adminId: "a1", rateId: third, approve: true })).rejects.toThrow(/no longer awaiting/);
  });
  it("a new proposal replaces the one waiting, and a retired check type cannot be proposed", async () => {
    await sf.proposeRate(deps(), { sellerId: seller, serviceTypeId: "t2", rateKesCents: 5000 });
    await sf.proposeRate(deps(), { sellerId: seller, serviceTypeId: "t2", rateKesCents: 5500 });
    expect((await sf.listPendingRates(store)).filter((r) => r.service.name === "AI report")).toHaveLength(1);
    await expect(sf.proposeRate(deps(), { sellerId: seller, serviceTypeId: "t3", rateKesCents: 5000 })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(sf.proposeRate(deps(), { sellerId: "u2", serviceTypeId: "t2", rateKesCents: 5000 })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
  it("the administrator sets a rate directly and the booking rules see it", async () => {
    await sf.setRate(deps(), { adminId: "a1", sellerId: seller, serviceTypeId: "t2", rateKesCents: 7000, note: "Agreed by phone" });
    await expect(sf.setRate(deps(), { adminId: "a1", sellerId: seller, serviceTypeId: "t2", rateKesCents: 7000 })).rejects.toThrow(/already the approved/);
    await expect(sf.setRate(deps(), { adminId: "a1", sellerId: "ghost", serviceTypeId: "t2", rateKesCents: 7000 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await store.query({ collection: "sellerRates", where: [["sellerId", seller], ["serviceTypeId", "t2"], ["status", "approved"]] })).toHaveLength(1);
  });
  it("saves the delivery time and limits changes per day", async () => {
    await sf.setDeliveryTime(deps(), seller, 90);
    expect((await sf.sellerProfile(store, seller))!.delivery_minutes).toBe(90);
    await expect(sf.setDeliveryTime(deps(), seller, 2)).rejects.toMatchObject({ code: "VALIDATION" });
    for (let i = 0; i < 19; i++) await sf.setDeliveryTime(deps(), seller, 100 + i);
    await expect(sf.setDeliveryTime(deps(), seller, 500)).rejects.toMatchObject({ code: "RATE_LIMITED" });
  });
  it("suspends and reinstates with reasons, and a suspended checker can change nothing", async () => {
    await expect(sf.suspendSeller(deps(), { adminId: "a1", sellerId: seller, reason: "x" })).rejects.toMatchObject({ code: "VALIDATION" });
    await sf.suspendSeller(deps(), { adminId: "a1", sellerId: seller, reason: "Missed three deadlines" });
    await expect(sf.suspendSeller(deps(), { adminId: "a1", sellerId: seller, reason: "Again please" })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(sf.setDeliveryTime(deps(), seller, 90)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await sf.sellerDetail(store, seller)).toMatchObject({ status: "suspended", suspension_reason: "Missed three deadlines" });
    await sf.reinstateSeller(deps(), { adminId: "a1", sellerId: seller, note: "Cleared after review" });
    await expect(sf.reinstateSeller(deps(), { adminId: "a1", sellerId: seller, note: "Cleared again" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await sf.listSellers(store))[0]).toMatchObject({ status: "active", account: { full_name: "Una Checker" } });
    const actions = (await store.query({ collection: "auditLogs", where: [["subjectId", seller]], orderBy: ["at", "asc"] })).map((r) => r.data.action);
    expect(actions).toEqual(expect.arrayContaining(["seller.suspended", "seller.reinstated"]));
    expect(await sf.accountContact(store, seller)).toEqual({ email: "u1@example.com", phone: null });
  });
});
