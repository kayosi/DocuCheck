import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createFixtures, createTestDatabase, type Fixtures, type TestDatabase } from "./harness";

describe("seller onboarding and management", () => {
  let db: TestDatabase;
  let fx: Fixtures;
  let typeA: string;
  let typeB: string;
  let admin: string;

  beforeAll(async () => {
    db = await createTestDatabase();
    fx = await createFixtures(db);
    admin = fx.adminId;
    typeA = fx.serviceTypeId;
    typeB = await createType("second_check", "Second check");
  });
  afterAll(async () => {
    await db?.drop();
  });

  const call = (userId: string, sql: string, values: unknown[] = []) =>
    db.asUserCommit(userId, async (c) => (await c.query(sql, values)).rows[0]);
  const one = async (sql: string, values: unknown[] = []) =>
    (await db.pool.query(sql, values)).rows[0];

  async function createType(code: string, name: string) {
    const row = await call(
      admin,
      "select public.create_check_type($1, $2, '', '{ai_report}') as id",
      [code, name],
    );
    return row.id as string;
  }

  const apply = (
    userId: string,
    rates: unknown = [{ service_type_id: typeA, rate_kes_cents: 15000 }],
    delivery = 60,
  ) =>
    call(
      userId,
      `select public.submit_seller_application(
         'Fixture experience of at least twenty characters', 'Fixture tools',
         '+254712345678', '', $1, $2) as id`,
      [delivery, JSON.stringify(rates)],
    ).then((row) => row.id as string);

  const review = (actor: string, id: string, approve: boolean, note = "Fixture reason") =>
    call(actor, "select public.review_seller_application($1, $2, $3)", [id, approve, note]);

  async function approvedSeller(name = "approved") {
    const id = await fx.buyer(name);
    await review(admin, await apply(id), true);
    return id;
  }

  const pendingRate = async (sellerId: string) =>
    (
      await one(
        "select id from public.seller_rates where seller_id = $1 and status = 'proposed'",
        [sellerId],
      )
    ).id as string;

  const decisions = async (sellerId: string) =>
    (
      await db.pool.query(
        `select action, actor_id from public.audit_logs
         where metadata ->> 'seller_id' = $1 and action ~ '^seller(_application|_rate)?\\.[a-z]+ed$|\\.set$'
         order by id`,
        [sellerId],
      )
    ).rows;

  describe("applying", () => {
    it("stores the application and proposed rates, leaving the account a buyer", async () => {
      const id = await fx.buyer("applicant");
      await apply(id, [
        { service_type_id: typeA, rate_kes_cents: 15000 },
        { service_type_id: typeB, rate_kes_cents: 9000 },
      ]);
      expect(await one("select role from public.profiles where id = $1", [id])).toEqual({
        role: "buyer",
      });
      expect(
        await one(
          "select count(*)::int as n from public.seller_rates where seller_id = $1 and status = 'proposed'",
          [id],
        ),
      ).toEqual({ n: 2 });
    });

    it("gives no checker abilities before approval", async () => {
      const id = await fx.buyer("waiting");
      await apply(id);
      await expect(
        call(id, "select public.propose_seller_rate($1, 20000)", [typeA]),
      ).rejects.toMatchObject({ code: "DC403" });
      await expect(call(id, "select public.set_delivery_time(30)")).rejects.toMatchObject({
        code: "DC403",
      });
      await expect(fx.book(await fx.paidOrder(await fx.buyer()), id)).rejects.toThrow(
        /not approved and active/,
      );
    });

    it("allows only one pending application, even when submitted twice at once", async () => {
      const id = await fx.buyer("double");
      const results = await Promise.allSettled([apply(id), apply(id)]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      await expect(apply(id)).rejects.toMatchObject({ code: "DC409" });
    });

    it.each([
      ["no rates", []],
      ["an amount below the minimum", [{ service_type_id: "A", rate_kes_cents: 99 }]],
      ["an amount above the maximum", [{ service_type_id: "A", rate_kes_cents: 10000001 }]],
      [
        "a repeated check type",
        [
          { service_type_id: "A", rate_kes_cents: 200 },
          { service_type_id: "A", rate_kes_cents: 300 },
        ],
      ],
      [
        "an unknown check type",
        [{ service_type_id: "00000000-0000-4000-8000-000000000000", rate_kes_cents: 200 }],
      ],
    ])("rejects %s", async (_, rates) => {
      const id = await fx.buyer("invalid");
      const resolved = rates.map((r) => ({
        ...r,
        service_type_id: r.service_type_id === "A" ? typeA : r.service_type_id,
      }));
      await expect(apply(id, resolved)).rejects.toMatchObject({ code: "DC422" });
    });

    it("refuses accounts with buyer activity, checkers, admins and suspended accounts", async () => {
      const active = await fx.buyer("has-activity");
      await fx.order(active);
      await expect(apply(active)).rejects.toMatchObject({ code: "DC409" });
      await expect(apply(await fx.seller())).rejects.toMatchObject({ code: "DC403" });
      await expect(apply(admin)).rejects.toMatchObject({ code: "DC403" });
      const suspended = await fx.buyer("suspended");
      await db.pool.query("update public.profiles set status = 'suspended' where id = $1", [
        suspended,
      ]);
      await expect(apply(suspended)).rejects.toMatchObject({ code: "DC403" });
    });

    it("can be withdrawn, up to three attempts a day", async () => {
      const id = await fx.buyer("withdrawer");
      for (let i = 0; i < 3; i += 1) {
        await apply(id);
        await call(id, "select public.withdraw_seller_application()");
      }
      await expect(apply(id)).rejects.toMatchObject({ code: "DC429" });
      await expect(
        call(id, "select public.withdraw_seller_application()"),
      ).rejects.toMatchObject({ code: "DC404" });
    });
  });

  describe("review", () => {
    it("is reserved for the administrator", async () => {
      const applicant = await fx.buyer("self-approver");
      const application = await apply(applicant);
      for (const actor of [applicant, await fx.buyer(), await fx.seller()]) {
        await expect(review(actor, application, true)).rejects.toMatchObject({ code: "DC403" });
      }
      await expect(
        db.asAnon((c) =>
          c.query("select public.review_seller_application($1, true, '')", [application]),
        ),
      ).rejects.toThrow(/permission denied/);
    });

    it("creates the checker on approval and records who decided", async () => {
      const id = await fx.buyer("to-approve");
      await review(admin, await apply(id, undefined, 120), true, "");
      expect(
        await one(
          `select p.role, s.status, s.delivery_minutes, s.approved_by
           from public.profiles p join public.seller_profiles s on s.user_id = p.id
           where p.id = $1`,
          [id],
        ),
      ).toEqual({ role: "seller", status: "active", delivery_minutes: 120, approved_by: admin });
      expect(await decisions(id)).toEqual([
        { action: "seller_application.approved", actor_id: admin },
      ]);
    });

    it("needs a reason to reject, and rejects the proposed rates too", async () => {
      const id = await fx.buyer("to-reject");
      const application = await apply(id);
      await expect(review(admin, application, false, " ")).rejects.toMatchObject({
        code: "DC422",
      });
      await review(admin, application, false, "Not enough experience");
      expect(
        await one(
          `select p.role, r.status, r.decision_note from public.profiles p
           join public.seller_rates r on r.seller_id = p.id where p.id = $1`,
          [id],
        ),
      ).toEqual({ role: "buyer", status: "rejected", decision_note: "Not enough experience" });
      expect(await decisions(id)).toHaveLength(1);
    });

    it("decides an application exactly once", async () => {
      const application = await apply(await fx.buyer("raced"));
      const results = await Promise.allSettled([
        review(admin, application, true),
        review(admin, application, false),
      ]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    });

    it("cannot approve an account while an order is being created for it", async () => {
      const id = await fx.buyer("racing-order");
      const application = await apply(id);
      const client = await db.pool.connect();
      try {
        await client.query("begin");
        await client.query(
          `insert into public.orders (buyer_id, service_type_id, buyer_deadline_at)
           values ($1, $2, now() + interval '1 hour')`,
          [id, typeA],
        );
        const approval = review(admin, application, true).then(
          () => "approved",
          (error: { code: string }) => error.code,
        );
        await new Promise((resolve) => setTimeout(resolve, 150));
        await client.query("commit");
        expect(await approval).toBe("DC409");
      } finally {
        client.release();
      }
    });
  });

  describe("rates", () => {
    const decide = (actor: string, rate: string, approve: boolean, note = "Fixture reason") =>
      call(actor, "select public.decide_seller_rate($1, $2, $3)", [rate, approve, note]);

    it("cannot be decided before the application is approved", async () => {
      const id = await fx.buyer("early-rate");
      await apply(id);
      await expect(decide(admin, await pendingRate(id), true)).rejects.toMatchObject({
        code: "DC409",
      });
    });

    it("cannot be approved or set by the checker", async () => {
      const id = await approvedSeller("own-rate");
      await expect(decide(id, await pendingRate(id), true)).rejects.toMatchObject({
        code: "DC403",
      });
      await expect(
        call(id, "select public.set_seller_rate($1, $2, 99000, '')", [id, typeA]),
      ).rejects.toMatchObject({ code: "DC403" });
      await expect(
        db.asUser(id, (c) => c.query("update public.seller_rates set status = 'approved'")),
      ).rejects.toThrow(/permission denied/);
    });

    it("keeps one approved rate per type while a change waits", async () => {
      const id = await approvedSeller("repricer");
      await decide(admin, await pendingRate(id), true, "");
      await call(id, "select public.propose_seller_rate($1, 18000)", [typeA]);
      await call(id, "select public.propose_seller_rate($1, 20000)", [typeA]);
      const states = () =>
        db.pool
          .query(
            `select status, rate_kes_cents::int as rate from public.seller_rates
             where seller_id = $1 order by created_at, rate_kes_cents`,
            [id],
          )
          .then((r) => r.rows);
      expect(await states()).toEqual([
        { status: "approved", rate: 15000 },
        { status: "superseded", rate: 18000 },
        { status: "proposed", rate: 20000 },
      ]);
      await decide(admin, await pendingRate(id), true, "");
      expect((await states()).map((r) => r.status)).toEqual([
        "superseded",
        "superseded",
        "approved",
      ]);
    });

    it("lets the administrator set a rate directly, replacing any proposal", async () => {
      const id = await approvedSeller("set-rate");
      await call(admin, "select public.set_seller_rate($1, $2, 12000, 'Agreed by phone')", [
        id,
        typeA,
      ]);
      const { rows } = await db.pool.query(
        "select status from public.seller_rates where seller_id = $1 order by created_at",
        [id],
      );
      expect(rows.map((r) => r.status)).toEqual(["superseded", "approved"]);
      expect((await decisions(id)).map((d) => d.action)).toContain("seller_rate.set");
    });

    it("records rejections with a required reason", async () => {
      const id = await approvedSeller("rate-reject");
      const rate = await pendingRate(id);
      await expect(decide(admin, rate, false, "")).rejects.toMatchObject({ code: "DC422" });
      await decide(admin, rate, false, "Too high");
      await expect(decide(admin, rate, true)).rejects.toMatchObject({ code: "DC409" });
      expect((await decisions(id)).at(-1)).toEqual({
        action: "seller_rate.rejected",
        actor_id: admin,
      });
    });
  });

  describe("suspension", () => {
    const suspend = (actor: string, id: string, reason = "Under investigation") =>
      call(actor, "select public.suspend_seller($1, $2)", [id, reason]);
    const reinstate = (actor: string, id: string, note = "Investigation closed") =>
      call(actor, "select public.reinstate_seller($1, $2)", [id, note]);

    it("blocks checker actions until reinstated and records both decisions", async () => {
      const id = await approvedSeller("suspendee");
      await expect(suspend(admin, id, "")).rejects.toMatchObject({ code: "DC422" });
      await suspend(admin, id);
      await expect(suspend(admin, id)).rejects.toMatchObject({ code: "DC409" });
      await expect(
        call(id, "select public.propose_seller_rate($1, 20000)", [typeA]),
      ).rejects.toMatchObject({ code: "DC403" });
      await expect(call(id, "select public.set_delivery_time(30)")).rejects.toMatchObject({
        code: "DC403",
      });
      await expect(fx.book(await fx.paidOrder(await fx.buyer()), id)).rejects.toThrow(
        /not approved and active/,
      );
      await expect(reinstate(id, id)).rejects.toMatchObject({ code: "DC403" });
      await reinstate(admin, id);
      await call(id, "select public.set_delivery_time(30)");
      expect((await decisions(id)).map((d) => d.action)).toEqual([
        "seller_application.approved",
        "seller.suspended",
        "seller.reinstated",
      ]);
    });

    it("cannot be performed by anyone but the administrator", async () => {
      const target = await approvedSeller("target");
      for (const actor of [target, await fx.buyer(), await fx.seller()]) {
        await expect(suspend(actor, target)).rejects.toMatchObject({ code: "DC403" });
      }
    });

    it("makes a simultaneous booking wait, then refuses it", async () => {
      const id = await approvedSeller("booking-race");
      const order = await fx.paidOrder(await fx.buyer());
      const client = await db.pool.connect();
      try {
        await client.query("begin");
        await client.query("select set_config('request.jwt.claim.sub', $1, true)", [admin]);
        await client.query("select public.suspend_seller($1, 'Suspected leak')", [id]);
        const booking = fx.book(order, id).then(
          () => "booked",
          (error: Error) => error.message,
        );
        await new Promise((resolve) => setTimeout(resolve, 150));
        await client.query("commit");
        expect(await booking).toMatch(/not approved and active/);
      } finally {
        client.release();
      }
    });
  });

  describe("delivery time", () => {
    const set = (id: string, minutes: number) =>
      call(id, "select public.set_delivery_time($1)", [minutes]);

    it("ignores repeats and limits how often it changes", async () => {
      const id = await approvedSeller("indecisive");
      for (let i = 0; i < 30; i += 1) await set(id, 60);
      for (let i = 0; i < 20; i += 1) await set(id, i % 2 === 0 ? 30 : 60);
      await expect(set(id, 90)).rejects.toMatchObject({ code: "DC429" });
      await expect(set(id, 1)).rejects.toMatchObject({ code: "DC422" });
    });
  });

  describe("check types and contacts", () => {
    it("are managed by the administrator only", async () => {
      const buyer = await fx.buyer();
      for (const sql of [
        "select public.create_check_type('x_check', 'X check', '', '{ai_report}')",
        `select public.set_check_type_active('${typeB}', false)`,
        `select * from public.admin_account_contact('${admin}')`,
      ]) {
        await expect(call(buyer, sql)).rejects.toMatchObject({ code: "DC403" });
      }
      expect(await call(admin, "select email from public.admin_account_contact($1)", [buyer]))
        .toHaveProperty("email");
    });

    it("rejects duplicates and stops proposals for retired types", async () => {
      await expect(createType("second_check", "Another name")).rejects.toMatchObject({
        code: "DC409",
      });
      const retired = await createType("retired_check", "Retired check");
      await call(admin, "select public.set_check_type_active($1, false)", [retired]);
      const seller = await approvedSeller("retired-proposer");
      await expect(
        call(seller, "select public.propose_seller_rate($1, 5000)", [retired]),
      ).rejects.toMatchObject({ code: "DC422" });
    });
  });

  it("keeps applications, rates and decisions private", async () => {
    const owner = await fx.buyer("private-applicant");
    await apply(owner);
    const checker = await approvedSeller("other-checker");
    const buyer = await fx.buyer();
    for (const outsider of [checker, buyer]) {
      await db.asUser(outsider, async (c) => {
        for (const table of ["seller_applications", "seller_rates"]) {
          const column = table === "seller_applications" ? "user_id" : "seller_id";
          const { rowCount } = await c.query(
            `select 1 from public.${table} where ${column} = $1`,
            [owner],
          );
          expect(rowCount).toBe(0);
        }
        expect((await c.query("select 1 from public.audit_logs")).rowCount).toBe(0);
      });
    }
  });

  it("gives an applicant no way to promote themselves", async () => {
    const id = await fx.buyer("self-promoter");
    for (const sql of [
      "update public.profiles set role = 'seller'",
      "insert into public.seller_profiles (user_id, approved_by) values (auth.uid(), auth.uid())",
      "update public.seller_applications set status = 'approved'",
    ]) {
      await expect(db.asUser(id, (c) => c.query(sql))).rejects.toThrow(/permission denied/);
    }
  });

  it("copies the sign-in number into a phone user's profile", async () => {
    const row = await one(
      "insert into auth.users (phone) values ('254700000001') returning id",
    );
    expect(await one("select role, phone from public.profiles where id = $1", [row.id])).toEqual({
      role: "buyer",
      phone: "+254700000001",
    });
  });
});
