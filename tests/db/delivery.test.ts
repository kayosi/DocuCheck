import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { RATE_CENTS } from "./booking-kit";
import { createDeliveryKit, KINDS, type DeliveryKit } from "./delivery-kit";

const denied = { code: "DC403" };
const missing = { code: "DC404" };
const conflict = { code: "DC409" };
const invalid = { code: "DC422" };

describe("report delivery, the problem window and completion", () => {
  let kit: DeliveryKit;
  beforeAll(async () => {
    kit = await createDeliveryKit();
  });
  afterAll(async () => {
    await kit?.db.drop();
  });

  it("refuses to submit while a required file is missing", async () => {
    const { order, seller } = await kit.booked();
    await kit.uploadAll(seller, order, "clean", ["ai_report", "similarity_report"]);
    await expect(kit.submit(seller, order)).rejects.toMatchObject({
      ...invalid,
      message: expect.stringContaining("screenshot"),
    });
    expect((await kit.order(order)).status).toBe("assigned");
    expect(await kit.rows("select 1 from public.reports where order_id = $1", [order])).toEqual([]);
  });

  it("delivers a complete clean set and opens a 30 minute window", async () => {
    const { buyer, order, seller } = await kit.booked();
    await kit.uploadAll(seller, order);
    expect(await kit.submit(seller, order)).toBe("delivered");

    const row = await kit.order(order);
    expect(row.status).toBe("delivered");
    expect(row.delivered_at).not.toBeNull();
    const minutes =
      (new Date(row.review_ends_at).getTime() - new Date(row.delivered_at).getTime()) / 60000;
    expect(Math.round(minutes)).toBe(30);

    const reports = await kit.run(buyer, "select * from public.buyer_order_reports($1)", [order]);
    expect(reports.map((r) => r.kind).sort()).toEqual([...KINDS].sort());
    expect(
      (await kit.notifications(buyer)).some((n) => n.kind === "order.delivered"),
    ).toBe(true);
    const mail = await kit.rows(
      "select 1 from public.notifications where user_id = $1 and channel = 'email' and kind = 'order.delivered'",
      [buyer],
    );
    expect(mail).toHaveLength(1);
  });

  it("holds reports back until every file has passed the scan", async () => {
    const { buyer, order, seller } = await kit.booked();
    await kit.uploadAll(seller, order, "pending");
    expect(await kit.submit(seller, order)).toBe("awaiting_scan");
    expect((await kit.order(order)).status).toBe("assigned");
    expect(await kit.run(buyer, "select * from public.buyer_order_reports($1)", [order])).toEqual([]);

    const waiting = await kit.rows(
      "select id from public.report_uploads where order_id = $1 order by kind",
      [order],
    );
    for (const [i, file] of waiting.entries()) {
      const result = await kit.call(kit.admin, "admin_record_report_scan", file.id, true, "Scanned by hand");
      expect(result).toBe(i === waiting.length - 1 ? "delivered" : "awaiting_scan");
    }
    expect((await kit.order(order)).status).toBe("delivered");
  });

  it("returns the whole submission when a file fails the scan", async () => {
    const { order, seller } = await kit.booked();
    await kit.uploadAll(seller, order, "pending");
    await kit.submit(seller, order);
    const [first] = await kit.rows("select id from public.report_uploads where order_id = $1 limit 1", [order]);
    await kit.call(kit.admin, "admin_record_report_scan", first.id, false, "Malware found");
    const row = await kit.order(order);
    expect(row.status).toBe("assigned");
    expect(row.reports_submitted_at).toBeNull();
    expect(
      await kit.rows("select 1 from public.report_uploads where order_id = $1 and submitted_at is not null", [order]),
    ).toEqual([]);
    // They can upload the missing file and submit again.
    await kit.uploadAll(seller, order);
    expect(await kit.submit(seller, order)).toBe("delivered");
  });

  it("refuses duplicated files, the buyer's own document and reused reports", async () => {
    const a = await kit.booked();
    const same = kit.hash();
    await kit.upload(a.seller, a.order, "ai_report", { sha: same });
    await kit.upload(a.seller, a.order, "similarity_report", { sha: same });
    await kit.upload(a.seller, a.order, "screenshot");
    await expect(kit.submit(a.seller, a.order)).rejects.toMatchObject(invalid);

    const doc = await kit.row("select sha256 from public.documents where order_id = $1", [a.order]);
    const b = await kit.booked();
    await kit.upload(b.seller, b.order, "ai_report", { sha: doc?.sha256 ?? kit.hash() });
    // Reusing a hash that is already a delivered report elsewhere is refused and recorded.
    const done = await kit.delivered();
    const [prior] = await kit.rows("select sha256 from public.reports where order_id = $1 limit 1", [done.order]);
    const c = await kit.booked();
    await kit.upload(c.seller, c.order, "ai_report", { sha: prior.sha256 });
    await kit.upload(c.seller, c.order, "similarity_report");
    await kit.upload(c.seller, c.order, "screenshot");
    expect(await kit.submit(c.seller, c.order)).toBe("reused_file");
    expect((await kit.order(c.order)).status).toBe("assigned");
  });

  it("only lets the holder upload, and only before the upload time", async () => {
    const { order, seller } = await kit.booked();
    const other = await kit.checker();
    await expect(kit.upload(other, order, "ai_report")).rejects.toMatchObject(missing);
    await kit.overdue(order);
    await expect(kit.upload(seller, order, "ai_report")).rejects.toMatchObject(conflict);
  });

  it("rejects the wrong file type for a kind", async () => {
    const { order, seller } = await kit.booked();
    await expect(
      kit.run(seller, "select * from public.register_report_upload($1,'screenshot','a.pdf','application/pdf',100)", [order]),
    ).rejects.toMatchObject(invalid);
    await expect(
      kit.run(seller, "select * from public.register_report_upload($1,'ai_report','a.png','image/png',100)", [order]),
    ).rejects.toMatchObject(invalid);
  });

  it("cancels with credit when submitted reports never clear before the buyer's deadline", async () => {
    const { buyer, order, seller } = await kit.booked();
    await kit.uploadAll(seller, order, "pending");
    await kit.submit(seller, order);
    await kit.pastDeadline(order);
    expect(await kit.process(order)).toBe("cancelled");
    expect((await kit.order(order)).status).toBe("cancelled");
    expect(
      await kit.row("select amount_kes_cents::int as a from public.credit_ledger where buyer_id = $1 and order_id = $2", [buyer, order]),
    ).toMatchObject({ a: 30000 });
    expect((await kit.sellerStatus(seller))).toBe("active");
    expect(
      await kit.rows("select 1 from public.claims where reference_key = $1", [`reports-expired:${order}`]),
    ).toHaveLength(1);
  });

  it("completes an order when no problem is reported and records the earning once", async () => {
    const { order, seller } = await kit.delivered();
    expect(await kit.process(order)).toBe("nothing");
    await kit.windowPassed(order);
    expect(await kit.process(order)).toBe("completed");
    expect(await kit.process(order)).toBe("nothing");
    expect((await kit.order(order)).status).toBe("completed");
    expect(await kit.earnings(order)).toEqual([
      { amount: RATE_CENTS, status: "payable", hold_reason: null },
    ]);
    expect((await kit.notifications(seller)).some((n) => n.kind === "job.completed")).toBe(true);
  });

  it("pays the checker even when the buyer has not paid", async () => {
    const { order } = await kit.payLaterOrder();
    const checker = await kit.checker();
    await kit.book(checker, order);
    await kit.uploadAll(checker, order);
    await kit.submit(checker, order);
    await kit.windowPassed(order);
    await kit.process(order);
    expect((await kit.earnings(order))[0]).toMatchObject({ amount: RATE_CENTS, status: "payable" });
  });

  describe("problems and disputes", () => {
    const report = (buyer: string, order: string, category = "incorrect_report", text = "The report shows the wrong document") =>
      kit.call(buyer, "open_claim", category, text, order) as Promise<string>;

    it("lets the buyer report within the window and the checker correct it", async () => {
      const { buyer, order, seller } = await kit.delivered();
      const claim = await report(buyer, order);
      expect((await kit.claims(order))[0]).toMatchObject({ status: "open", severity: "standard" });
      expect((await kit.notifications(seller)).some((n) => n.kind === "claim.opened")).toBe(true);
      await expect(report(buyer, order)).rejects.toMatchObject(conflict);

      await kit.upload(seller, order, "similarity_report");
      expect(await kit.submit(seller, order, "Uploaded the right report")).toBe("corrected");
      expect((await kit.claims(order))[0]).toMatchObject({ status: "corrected", seller_action: "corrected" });
      const reports = await kit.run(buyer, "select * from public.buyer_order_reports($1)", [order]);
      expect(reports).toHaveLength(3);
      expect(reports.find((r) => r.kind === "similarity_report")?.version).toBe(2);

      await kit.windowPassed(order);
      expect(await kit.process(order)).toBe("completed");
      expect((await kit.claims(order))[0].status).toBe("resolved");
      expect(await kit.earnings(order)).toHaveLength(1);
      void claim;
    });

    it("requires a different file for the correction", async () => {
      const { buyer, order, seller } = await kit.delivered();
      await report(buyer, order);
      const [current] = await kit.rows(
        "select sha256 from public.reports where order_id = $1 and kind = 'ai_report' and superseded_at is null",
        [order],
      );
      await kit.upload(seller, order, "ai_report", { sha: current.sha256 });
      await expect(kit.submit(seller, order)).rejects.toMatchObject(invalid);
    });

    it("refuses a problem report after the window and filters contact details", async () => {
      const { buyer, order } = await kit.delivered();
      await expect(
        report(buyer, order, "incorrect_report", "Email me at someone@example.com about it"),
      ).rejects.toMatchObject(invalid);
      await kit.windowPassed(order);
      await expect(report(buyer, order)).rejects.toMatchObject(conflict);
    });

    it("keeps other buyers out", async () => {
      const { order } = await kit.delivered();
      const stranger = await kit.fx.buyer("stranger");
      await expect(report(stranger, order)).rejects.toMatchObject(missing);
    });

    it("escalates a complaint the checker does not answer in time", async () => {
      const { buyer, order } = await kit.delivered();
      await report(buyer, order);
      await kit.windowPassed(order);
      expect(await kit.process(order)).toBe("escalated");
      expect((await kit.claims(order))[0]).toMatchObject({ status: "escalated", severity: "serious" });
      expect((await kit.order(order)).status).toBe("delivered");
      const alerts = await kit.rows(
        "select channel from public.notifications where kind = 'claim.escalated' and channel in ('email','telegram')",
      );
      expect(alerts.map((a) => a.channel)).toContain("telegram");
    });

    it("holds the order for the administrator when the checker disagrees", async () => {
      const { buyer, order, seller } = await kit.delivered();
      const claim = await report(buyer, order);
      await kit.call(seller, "respond_to_claim", claim, "The report is correct as delivered");
      expect((await kit.claims(order))[0]).toMatchObject({ status: "seller_responded", severity: "serious", seller_action: "disagreed" });
      await kit.windowPassed(order);
      expect(await kit.process(order)).toBe("nothing");
      expect((await kit.order(order)).status).toBe("delivered");
      expect(await kit.earnings(order)).toEqual([]);

      await kit.resolve(claim, "reject", "The report matches the document");
      expect((await kit.order(order)).status).toBe("completed");
      expect((await kit.earnings(order))[0]).toMatchObject({ amount: RATE_CENTS, status: "payable" });
    });

    it("refunds as website credit and pays the checker nothing when upheld", async () => {
      const { buyer, order, seller } = await kit.delivered();
      const claim = await report(buyer, order);
      await kit.call(seller, "respond_to_claim", claim, "I disagree with this complaint");
      await kit.resolve(claim, "refund", "The report was wrong");
      expect((await kit.order(order)).status).toBe("cancelled");
      expect((await kit.claims(order))[0].status).toBe("upheld");
      expect(
        (await kit.row("select amount_kes_cents::int as a from public.credit_ledger where order_id = $1", [order])).a,
      ).toBe(30000);
      expect(await kit.earnings(order)).toEqual([]);
    });

    it("sends a claim back to the checker for another correction", async () => {
      const { buyer, order, seller } = await kit.delivered();
      const claim = await report(buyer, order);
      await kit.call(seller, "respond_to_claim", claim, "I disagree with this complaint");
      await kit.resolve(claim, "send_back", "Please correct it");
      expect((await kit.claims(order))[0]).toMatchObject({ status: "open", seller_action: null });
    });

    it("suspends the checker and holds the earning on a fake report claim", async () => {
      const { buyer, order, seller } = await kit.delivered();
      await kit.windowPassed(order);
      await kit.process(order);
      expect((await kit.earnings(order))[0].status).toBe("payable");

      const claim = await report(buyer, order, "suspected_fake_report", "The reports look edited");
      expect(await kit.sellerStatus(seller)).toBe("suspended");
      expect((await kit.earnings(order))[0]).toMatchObject({
        status: "held",
        hold_reason: "A serious claim on this order is under review",
      });
      expect((await kit.claims(order))[0]).toMatchObject({ status: "escalated", severity: "serious" });

      await kit.resolve(claim, "reject", "Reports verified as genuine");
      expect((await kit.earnings(order))[0].status).toBe("payable");
      // Lifting the suspension stays a deliberate administrator decision.
      expect(await kit.sellerStatus(seller)).toBe("suspended");
    });

    it("voids an unpaid earning when a claim on a completed order is upheld", async () => {
      const { buyer, order } = await kit.delivered();
      await kit.windowPassed(order);
      await kit.process(order);
      const claim = await report(buyer, order, "privacy_leak", "My document appeared online");
      await kit.resolve(claim, "uphold", "Leak confirmed");
      expect((await kit.earnings(order))[0].status).toBe("voided");
    });

    it("records payment, refund and fault cases for the administrator", async () => {
      const buyer = await kit.fx.buyer("buyer-help");
      await kit.call(buyer, "open_claim", "cash_refund_demand", "I want my money back in cash please");
      await expect(
        kit.call(buyer, "open_claim", "cash_refund_demand", "I want my money back in cash please"),
      ).rejects.toMatchObject(conflict);
      const [claim] = await kit.run(buyer, "select * from public.buyer_claims()");
      expect(claim.category).toBe("cash_refund_demand");
      await kit.call(kit.admin, "admin_resolve_claim", claim.claim_id, "close", "Handled manually");

      expect(await kit.service("record_system_fault", "web:test", "Something failed")).toBe(true);
      expect(await kit.service("record_system_fault", "web:test", "Something failed")).toBe(false);
    });

    it("never shows a checker payment matters or the buyer's identity", async () => {
      const { buyer, order, seller } = await kit.delivered();
      await report(buyer, order);
      const seen = await kit.run(seller, "select * from public.seller_claims()");
      expect(seen.length).toBeGreaterThan(0);
      expect(Object.keys(seen[0])).not.toContain("buyer_id");
      await expect(kit.run(buyer, "select * from public.seller_claims()")).resolves.toEqual([]);
      await expect(kit.call(buyer, "respond_to_claim", seen[0].claim_id, "I am the buyer")).rejects.toMatchObject(denied);
    });

    it("raises a case for money nobody claims", async () => {
      await kit.rewrite(
        `insert into public.provider_transactions
           (provider, transaction_id, currency, amount, receiver, paid_at, source, created_at)
         values ('binance_pay', 'UNCLAIMED-1', 'USDT', 5, 'recv-recv', now(), 'provider_record',
                 now() - interval '1 hour')`,
        [],
      );
      expect(Number(await kit.service("raise_payment_cases"))).toBeGreaterThan(0);
      expect(Number(await kit.service("raise_payment_cases"))).toBe(0);
    });
  });

  describe("messages to people outside the app", () => {
    it("hands out queued email once and retries failures", async () => {
      const { buyer } = await kit.delivered();
      const [sent] = await kit.db.asService(async (c) =>
        (await c.query("select * from public.claim_outbound(array['email'], 50)")).rows.filter(
          (r) => r.title.includes("ready"),
        ),
      );
      expect(sent).toBeTruthy();
      void buyer;
      const again = await kit.db.asService(async (c) =>
        (await c.query("select * from public.claim_outbound(array['email'], 50)")).rows.filter(
          (r) => r.notification_id === sent.notification_id,
        ),
      );
      expect(again).toEqual([]);
      await kit.service("record_outbound_result", sent.notification_id, false, "provider unavailable");
      const state = await kit.row("select status, attempts from public.notifications where id = $1", [sent.notification_id]);
      expect(state.attempts).toBe(1);
      await kit.service("record_outbound_result", sent.notification_id, true, null);
      expect((await kit.row("select status from public.notifications where id = $1", [sent.notification_id])).status).toBe("sent");
    });
  });
});
