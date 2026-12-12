import { describe, expect, it } from "vitest";

import { MemoryStore } from "@/lib/store/memory";

import { creditRuleChecks, storeContract } from "../store/contract";

storeContract("memory store", () => new MemoryStore());
creditRuleChecks();

describe("memory store transaction rules", () => {
  it("refuses a read after a write, as Firestore does", async () => {
    const store = new MemoryStore();
    await expect(
      store.transaction(async (tx) => {
        tx.create("a/1", { x: 1 });
        await tx.get("a/1");
      }),
    ).rejects.toThrow("read before it writes");
  });
});
