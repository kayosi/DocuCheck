import { describe, expect, it } from "vitest";

import { AppError } from "@/lib/errors";
import { writeAudit } from "@/lib/store/audit";
import { prepareNext } from "@/lib/store/counter";
import { newId } from "@/lib/store/keys";
import {
  CREDIT_ENTRY_TYPES,
  ledgerCheck,
  prepareCreditEntry,
  validateCreditEntry,
  writeJournal,
  type CreditEntryInput,
} from "@/lib/store/ledger";
import type { Store } from "@/lib/store/types";
import { prepareUnique, releaseUnique } from "@/lib/store/unique";

const AT = "2026-12-10T08:00:00.000Z";
const code = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return error instanceof AppError ? error.code : `OTHER:${String(error)}`;
  }
  return "OK";
};

/**
 * One suite for every Store. The memory store must pass it in unit tests, and
 * the Firestore store must pass the same suite against the emulator
 * (npm run test:emulator). A difference between them is a bug in one of them.
 */
export function storeContract(label: string, make: () => Store) {
  describe(`${label}: transactions`, () => {
    it("creates, reads, merges and deletes documents", async () => {
      const store = make();
      const id = newId();
      await store.transaction(async (tx) => tx.create(`things/${id}`, { a: 1, b: "x" }));
      await store.transaction(async (tx) => tx.update(`things/${id}`, { b: "y" }));
      expect(await store.get(`things/${id}`)).toEqual({ a: 1, b: "y" });
      await store.transaction(async (tx) => tx.delete(`things/${id}`));
      expect(await store.get(`things/${id}`)).toBeNull();
    });

    it("refuses to create a document that exists, and to update one that does not", async () => {
      const store = make();
      const id = newId();
      await store.transaction(async (tx) => tx.create(`things/${id}`, { a: 1 }));
      expect(await code(store.transaction(async (tx) => tx.create(`things/${id}`, { a: 2 })))).toBe("CONFLICT");
      expect(await code(store.transaction(async (tx) => tx.update(`things/${newId()}`, { a: 2 })))).toBe("NOT_FOUND");
      expect(await store.get(`things/${id}`)).toEqual({ a: 1 });
    });

    it("applies all writes or none", async () => {
      const store = make();
      const a = newId();
      const b = newId();
      await store.transaction(async (tx) => tx.create(`things/${b}`, { n: 0 }));
      const outcome = await code(
        store.transaction(async (tx) => {
          tx.create(`things/${a}`, { n: 1 });
          tx.create(`things/${b}`, { n: 2 });
        }),
      );
      expect(outcome).toBe("CONFLICT");
      expect(await store.get(`things/${a}`)).toBeNull();
    });

    it("does not lose updates when transactions race", async () => {
      const store = make();
      const id = newId();
      await store.transaction(async (tx) => tx.create(`counts/${id}`, { n: 0 }));
      await Promise.all(
        Array.from({ length: 8 }, () =>
          store.transaction(async (tx) => {
            const doc = await tx.get(`counts/${id}`);
            tx.set(`counts/${id}`, { n: (doc!.n as number) + 1 });
          }),
        ),
      );
      expect((await store.get(`counts/${id}`))!.n).toBe(8);
    });

    it("queries by equality and sums a field", async () => {
      const store = make();
      const group = newId();
      await store.transaction(async (tx) => {
        tx.create(`rows/${newId()}`, { group, v: 2 });
        tx.create(`rows/${newId()}`, { group, v: 3 });
        tx.create(`rows/${newId()}`, { group: "other", v: 100 });
      });
      expect(await store.query({ collection: "rows", where: [["group", group]] })).toHaveLength(2);
      expect(await store.sum({ collection: "rows", where: [["group", group]] }, "v")).toBe(5);
    });
  });

  describe(`${label}: unique values`, () => {
    it("lets one of two racing claims win", async () => {
      const store = make();
      const txid = `TX-${newId()}`;
      const claim = (owner: string) =>
        store.transaction(async (tx) => {
          const c = await prepareUnique(tx, "provider-txid", txid, { owner }, "Already used.", { caseInsensitive: true });
          c.apply();
        });
      const results = await Promise.all([code(claim("a")), code(claim("b"))]);
      expect(results.filter((r) => r === "OK")).toHaveLength(1);
      expect(results.filter((r) => r === "CONFLICT")).toHaveLength(1);
    });

    it("treats letter case as the same value when asked, and frees a value on release", async () => {
      const store = make();
      const txid = `Tx-${newId()}`;
      await store.transaction(async (tx) => (await prepareUnique(tx, "t", txid, {}, "x", { caseInsensitive: true })).apply());
      const again = store.transaction(async (tx) => (await prepareUnique(tx, "t", txid.toUpperCase(), {}, "taken", { caseInsensitive: true })).apply());
      expect(await code(again)).toBe("CONFLICT");
      await store.transaction(async (tx) => releaseUnique(tx, "t", txid, { caseInsensitive: true }));
      await store.transaction(async (tx) => (await prepareUnique(tx, "t", txid, {}, "x", { caseInsensitive: true })).apply());
    });
  });

  describe(`${label}: counters and audit`, () => {
    it("hands out each number once, in order, under contention", async () => {
      const store = make();
      const name = `orders-${newId()}`;
      const values = await Promise.all(
        Array.from({ length: 6 }, () =>
          store.transaction(async (tx) => {
            const next = await prepareNext(tx, name);
            next.apply();
            return next.value;
          }),
        ),
      );
      expect([...values].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6]);
    });

    it("appends audit entries", async () => {
      const store = make();
      const entity = newId();
      await store.transaction(async (tx) => void writeAudit(tx, { actorId: "admin", action: "x.y", entityType: "thing", entityId: entity, at: AT }));
      expect(await store.query({ collection: "auditLogs", where: [["entityId", entity]] })).toHaveLength(1);
    });
  });

  describe(`${label}: website credit and the journal`, () => {
    const entry = (over: Partial<CreditEntryInput>): CreditEntryInput => ({
      buyerId: "buyer-1",
      amountKesCents: 10_000,
      entryType: "payment_credit",
      providerRecordId: "rec-1",
      note: "Checked the payment",
      createdBy: "admin-1",
      idempotencyKey: `key-${newId()}`,
      at: AT,
      ...over,
    });
    const post = (store: Store, input: CreditEntryInput) =>
      store.transaction(async (tx) => {
        const prepared = await prepareCreditEntry(tx, input);
        prepared.apply();
        return prepared;
      });
    const balance = async (store: Store, buyer: string) =>
      ((await store.get(`creditBalances/${buyer}`))?.balanceKesCents as number | undefined) ?? 0;

    it("adds credit, keeps the journal balanced, and posts a key once", async () => {
      const store = make();
      const buyer = `b-${newId()}`;
      const input = entry({ buyerId: buyer });
      const first = await post(store, input);
      const second = await post(store, input);
      expect(first.replay).toBe(false);
      expect(second.replay).toBe(true);
      expect(await balance(store, buyer)).toBe(10_000);
      expect((await ledgerCheck(store)).ok).toBe(true);
    });

    it("never lets credit go below zero, even when spends race", async () => {
      const store = make();
      const buyer = `b-${newId()}`;
      await post(store, entry({ buyerId: buyer, amountKesCents: 10_000 }));
      const spend = () =>
        post(store, entry({ buyerId: buyer, entryType: "subscription_spend", amountKesCents: -6_000, providerRecordId: undefined, note: undefined }));
      const results = await Promise.all([code(spend()), code(spend())]);
      expect(results.sort()).toEqual(["CONFLICT", "OK"]);
      expect(await balance(store, buyer)).toBe(4_000);
      expect((await ledgerCheck(store)).ok).toBe(true);
    });

    it("credits a cancelled order once, from what the order holds", async () => {
      const store = make();
      const buyer = `b-${newId()}`;
      const order = `o-${newId()}`;
      // The order was paid: cash in, held for the order.
      await store.transaction(async (tx) => {
        writeJournal(tx, { event: "payment_received", lines: { cash: 5_000, order_funds: -5_000 }, key: `pay-${order}`, sourceId: order, orderId: order, buyerId: buyer, at: AT });
      });
      const cancel = () =>
        post(store, entry({ buyerId: buyer, entryType: "cancellation_credit", amountKesCents: 5_000, orderId: order, providerRecordId: undefined, note: undefined, createdBy: undefined }));
      expect(await code(cancel())).toBe("OK");
      expect(await code(cancel())).toBe("CONFLICT");
      expect(await balance(store, buyer)).toBe(5_000);
      const accounts = await store.get(`orderAccounts/${order}`);
      expect((accounts!.balances as Record<string, number>).order_funds).toBe(0);
      expect((await ledgerCheck(store)).ok).toBe(true);
    });

    it("refuses an entry that does not balance", async () => {
      const store = make();
      const outcome = await code(
        store.transaction(async (tx) => void writeJournal(tx, { event: "sale", lines: { cash: 100, sales: -90 }, key: "k", sourceId: "s", at: AT })),
      );
      expect(outcome).toBe("INTERNAL");
    });
  });
}

/** Pure rule checks. These need no store. */
export function creditRuleChecks() {
  const base: CreditEntryInput = { buyerId: "b", amountKesCents: 100, entryType: "payment_credit", idempotencyKey: "key-12345678", at: AT };
  describe("credit entry rules", () => {
    it("matches the rules the database enforced", () => {
      const good: Record<string, Partial<CreditEntryInput>> = {
        cancellation_credit: { entryType: "cancellation_credit", orderId: "o" },
        order_spend: { entryType: "order_spend", amountKesCents: -100, orderId: "o" },
        cash_refund: { entryType: "cash_refund", amountKesCents: -100, externalReference: "bank-ref-1", createdBy: "a" },
        admin_adjustment: { entryType: "admin_adjustment", amountKesCents: -100, note: "fix", createdBy: "a" },
        payment_credit: { entryType: "payment_credit", providerRecordId: "r", note: "n", createdBy: "a" },
        subscription_spend: { entryType: "subscription_spend", amountKesCents: -100, createdBy: "a" },
      };
      expect(Object.keys(good).sort()).toEqual([...CREDIT_ENTRY_TYPES].sort());
      for (const patch of Object.values(good)) expect(() => validateCreditEntry({ ...base, ...patch })).not.toThrow();
    });

    it("rejects wrong signs, missing parts and bad numbers", () => {
      const bads: Partial<CreditEntryInput>[] = [
        { entryType: "cancellation_credit", orderId: "o", amountKesCents: -100 },
        { entryType: "order_spend", amountKesCents: 100, orderId: "o" },
        { entryType: "order_spend", amountKesCents: -100 },
        { entryType: "cash_refund", amountKesCents: -100, createdBy: "a" },
        { entryType: "admin_adjustment", createdBy: "a" },
        { entryType: "payment_credit", providerRecordId: "r", createdBy: "a" },
        { entryType: "payment_credit", note: "n", createdBy: "a" },
        { entryType: "payment_credit", providerRecordId: "r", note: "n" },
        { entryType: "subscription_spend", amountKesCents: -100, orderId: "o", createdBy: "a" },
        { providerRecordId: "r", note: "n", createdBy: "a", amountKesCents: 0 },
        { providerRecordId: "r", note: "n", createdBy: "a", amountKesCents: 1.5 },
        { providerRecordId: "r", note: "n", createdBy: "a", idempotencyKey: "short" },
      ];
      for (const patch of bads) expect(() => validateCreditEntry({ ...base, ...patch })).toThrow();
    });
  });
}
