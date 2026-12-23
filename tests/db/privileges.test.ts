import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ORDER_TRANSITIONS } from "@/features/orders/status";
import { kesCentsToUsdt } from "@/lib/money";

import { createTestDatabase, type TestDatabase } from "./harness";

describe("database privileges and shared rules", () => {
  let db: TestDatabase;

  beforeAll(async () => {
    db = await createTestDatabase();
  });
  afterAll(async () => {
    await db?.drop();
  });

  const rows = async (sql: string) => (await db.pool.query(sql)).rows;

  it("enables row level security on every public table", async () => {
    expect(
      await rows(`select c.relname from pg_class c
        where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
          and not c.relrowsecurity`),
    ).toEqual([]);
  });

  it("gives anonymous visitors no table, column or function access", async () => {
    expect(
      await rows(`select c.relname from pg_class c
        where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v')
          and (has_table_privilege('anon', c.oid, 'select, insert, update, delete, truncate')
            or has_any_column_privilege('anon', c.oid, 'select, insert, update'))`),
    ).toEqual([]);
    expect(
      await rows(`select p.proname from pg_proc p
        where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace)
          and has_function_privilege('anon', p.oid, 'execute')
          and has_schema_privilege('anon', p.pronamespace, 'usage')`),
    ).toEqual([]);
  });

  it("limits signed-in users to reading, plus two narrow column updates", async () => {
    expect(
      await rows(`select c.relname from pg_class c
        where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v')
          and (has_table_privilege('authenticated', c.oid, 'insert, update, delete, truncate')
            or has_any_column_privilege('authenticated', c.oid, 'insert'))`),
    ).toEqual([]);
    expect(
      await rows(`select c.relname || '.' || a.attname as column
        from pg_class c join pg_attribute a on a.attrelid = c.oid
        where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
          and a.attnum > 0 and not a.attisdropped
          and has_column_privilege('authenticated', c.oid, a.attnum, 'update')
        order by 1`),
    ).toEqual([
      { column: "notifications.read_at" },
      { column: "profiles.full_name" },
      { column: "profiles.phone" },
    ]);
  });

  it("never lets the application delete rows or rewrite ledgers", async () => {
    expect(
      await rows(`select c.relname from pg_class c
        where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v')
          and has_table_privilege('service_role', c.oid, 'delete, truncate')`),
    ).toEqual([]);
    for (const table of [
      "audit_logs",
      "credit_ledger",
      "seller_payouts",
      "order_status_history",
      "ledger_journal",
      "ledger_lines",
      "provider_transactions",
      "provider_transaction_uses",
      "payment_requests",
      "payment_reviews",
      "marketplace_settings",
      "job_heartbeats",
    ]) {
      const [result] = await rows(
        `select has_table_privilege('service_role', 'public.${table}', 'update') as can_update`,
      );
      expect(result.can_update, table).toBe(false);
    }
  });

  it("exposes only the reviewed functions to signed-in users", async () => {
    expect(
      await rows(`select p.proname from pg_proc p
        where p.pronamespace = 'public'::regnamespace
          and has_function_privilege('authenticated', p.oid, 'execute')
        order by p.proname collate "C"`),
    ).toEqual(
      [
        ...[
          "admin_ai_services",
          "admin_homework_accept",
          "admin_homework_close",
          "admin_homework_confirm_payment",
          "admin_homework_file",
          "admin_homework_list",
          "admin_homework_offer",
          "admin_homework_send",
          "buyer_create_homework",
          "buyer_homework_accept",
          "buyer_homework_close",
          "buyer_homework_list",
          "buyer_homework_offer",
          "buyer_homework_pay",
          "buyer_homework_send",
          "homework_request",
          "homework_thread",
          "register_homework_upload",
          "admin_support_close",
          "admin_support_conversations",
          "admin_support_reply",
          "admin_support_thread",
          "admin_cancel_subscription",
          "admin_ai_cost_report",
          "admin_decline_pay_later_request",
          "admin_pay_later_requests",
          "buyer_pay_later_request",
          "buyer_request_pay_later",
          "admin_set_ai_service_costs",
          "admin_fulfil_topup",
          "admin_fulfil_topup_with_receipt",
          "admin_reject_topup",
          "admin_topups",
          "buyer_request_topup",
          "buyer_topups",
          "admin_grant_subscription",
          "admin_plans",
          "admin_save_ai_service",
          "admin_save_plan",
          "admin_subscription_summary",
          "admin_subscriptions",
          "begin_ai_message",
          "buy_subscription",
          "buyer_ai_conversations",
          "buyer_ai_messages",
          "buyer_ai_services",
          "buyer_plans",
          "buyer_subscriptions",
          "delete_ai_conversation",
          "fail_ai_message",
          "finish_ai_message",
          "start_ai_conversation",
          "admin_late_jobs",
          "admin_pay_later_accounts",
          "admin_payout_history",
          "admin_record_payout",
          "admin_sales_report",
          "admin_seller_balances",
          "admin_seller_performance",
          "admin_set_pay_later",
          "admin_system_health",
          "admin_unpaid_pay_later",
          "buyer_pay_later",
          "create_telegram_link_code",
          "seller_telegram_linked",
          "unlink_telegram",
          "use_pay_later",
        ],
        "admin_account_contact",
        "admin_adjust_credit",
        "admin_cancel_order",
        "admin_chat",
        "admin_confirm_payment",
        "admin_credit_notes",
        "admin_credit_record",
        "admin_dismiss_mismatch",
        "admin_find_buyers",
        "admin_flagged_chats",
        "admin_ledger_check",
        "admin_order_queue",
        "admin_pending_scans",
        "admin_quote_record_credit",
        "admin_record_cash_refund",
        "admin_record_chat_scan",
        "admin_record_document_scan",
        "admin_record_receipt",
        "admin_record_report_scan",
        "admin_reject_payment",
        "admin_release_order",
        "admin_resolve_claim",
        "admin_scan_file",
        "admin_set_booking",
        "apply_credit",
        "book_order",
        "buyer_claims",
        "buyer_order_reports",
        "cancel_order",
        "chat_attachment",
        "chat_messages_for",
        "chat_state",
        "close_claim_as_buyer",
        "create_check_type",
        "decide_seller_rate",
        "open_claim",
        "order_timeline",
        "place_order",
        "propose_seller_rate",
        "register_chat_upload",
        "register_evidence_upload",
        "register_report_upload",
        "register_upload",
        "reinstate_seller",
        "reject_correction",
        "respond_to_claim",
        "retire_buyer_price",
        "retire_payment_method",
        "review_seller_application",
        "seller_booking_status",
        "seller_claims",
        "seller_job_documents",
        "seller_jobs",
        "seller_open_jobs",
        "seller_report_files",
        "send_chat_message",
        "set_buyer_price",
        "set_check_type_active",
        "set_delivery_time",
        "set_exchange_rate",
        "set_payment_method",
        "set_seller_rate",
        "submit_payment",
        "submit_reports",
        "submit_seller_application",
        "suspend_seller",
        "withdraw_payment",
        "withdraw_seller_application",
      ]
        .sort()
        .map((proname) => ({ proname })),
    );
  });

  it("pins the search path of every security definer function", async () => {
    expect(
      await rows(`select p.proname from pg_proc p
        where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace)
          and p.prosecdef
          and not coalesce(p.proconfig::text like '%search_path=%', false)`),
    ).toEqual([]);
  });

  it("creates only private storage buckets with no browser policies", async () => {
    expect(
      await rows("select id, public from storage.buckets order by id"),
    ).toEqual([
      { id: "chat", public: false },
      { id: "documents", public: false },
      { id: "homework", public: false },
      { id: "payment-evidence", public: false },
      { id: "reports", public: false },
    ]);
  });

  it("uses the same order transitions as the application", async () => {
    const statuses = Object.keys(ORDER_TRANSITIONS);
    for (const from of statuses) {
      for (const to of statuses) {
        const { rows: result } = await db.pool.query(
          "select private.order_transition_allowed($1, $2) as allowed",
          [from, to],
        );
        expect(result[0].allowed, `${from} -> ${to}`).toBe(
          (ORDER_TRANSITIONS as Record<string, readonly string[]>)[
            from
          ]!.includes(to),
        );
      }
    }
  });

  it("converts KES to USDT exactly as the application does", async () => {
    const rates = [
      "129.5",
      "129.5000",
      "0.0001",
      "100",
      "3",
      "152.3377",
      "99999999.9999",
    ];
    const amounts = [1, 99, 100, 12950, 12951, 30000, 123456789, 900719925474];
    for (const rate of rates) {
      for (const cents of amounts) {
        const { rows: result } = await db.pool.query(
          "select private.kes_cents_to_usdt($1, $2)::numeric(30, 2)::text as usdt",
          [cents, rate],
        );
        expect(kesCentsToUsdt(cents, rate), `${cents} at ${rate}`).toBe(
          result[0].usdt,
        );
      }
    }
  });
});
