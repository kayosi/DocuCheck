import { beforeEach, describe, expect, it, vi } from "vitest";

import { idleState, type ActionState } from "@/lib/action-state";

// Server actions can be called directly by anyone, whatever the interface shows.
// These tests call them as each kind of user and watch what reaches Supabase.

const rpc = vi.fn();
const auth = {
  getUser: vi.fn(),
  signInWithPassword: vi.fn(),
  signInWithOtp: vi.fn(),
  verifyOtp: vi.fn(),
  updateUser: vi.fn(),
  signOut: vi.fn(),
};
const profile = vi.fn();
const grantPasswordRecovery = vi.fn();
const recordAudit = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    auth,
    rpc,
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: profile, single: profile }) }),
    }),
  }),
}));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`);
  },
  unstable_rethrow: (error: unknown) => {
    if (error instanceof Error && error.message.startsWith("redirect:")) throw error;
  },
}));
const revalidatePath = vi.fn();
vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("@/features/audit/record", () => ({ recordAudit }));
vi.mock("@/features/payments/verification.server", () => ({
  runPaymentCheck: vi.fn(),
}));
const runDeadlineSweep = vi.fn();
vi.mock("@/features/booking/deadlines.server", () => ({ runDeadlineSweep }));
vi.mock("@/features/auth/recovery", () => ({
  grantPasswordRecovery,
  hasPasswordRecovery: vi.fn(),
  clearPasswordRecovery: vi.fn(),
}));

const admin = await import("@/features/sellers/admin-actions");
const seller = await import("@/features/sellers/actions");
const catalog = await import("@/features/catalog/actions");
const accounts = await import("@/features/auth/actions");
const ordering = await import("@/features/orders/actions");
const pricing = await import("@/features/pricing/actions");
const payments = await import("@/features/payments/actions");
const finance = await import("@/features/finance/actions");
const booking = await import("@/features/booking/actions");

const ID = "3f0e8c9a-5b1d-4c7e-9a2f-1d6b4e8c0a11";
type Role = "buyer" | "seller" | "admin";
type Action = (state: ActionState, data: FormData) => Promise<ActionState>;

function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

function signedInAs(role: Role | null, status = "active") {
  auth.getUser.mockResolvedValue(
    role
      ? { data: { user: { id: "user-1", email: "a@fixture.test" } }, error: null }
      : { data: { user: null }, error: new Error("no session") },
  );
  profile.mockResolvedValue({
    data: role ? { id: "user-1", role, status, full_name: "Fixture", phone: null } : null,
    error: null,
  });
}

const ACTIONS: [string, Role, Action, Record<string, string>][] = [
  [
    "review application",
    "admin",
    admin.reviewApplicationAction,
    { applicationId: ID, decision: "approve" },
  ],
  ["decide rate", "admin", admin.decideRateAction, { rateId: ID, decision: "approve" }],
  [
    "set rate",
    "admin",
    admin.setRateAction,
    { sellerId: ID, serviceTypeId: ID, rate: "100" },
  ],
  ["suspend", "admin", admin.suspendSellerAction, { sellerId: ID, note: "Fixture reason" }],
  ["reinstate", "admin", admin.reinstateSellerAction, { sellerId: ID, note: "Fixture reason" }],
  [
    "create check type",
    "admin",
    catalog.createCheckTypeAction,
    { name: "Fixture", ai_report: "on" },
  ],
  [
    "retire check type",
    "admin",
    catalog.setCheckTypeActiveAction,
    { serviceTypeId: ID, active: "false" },
  ],
  [
    "apply",
    "buyer",
    seller.submitApplicationAction,
    {
      experience: "Fixture experience of at least twenty characters",
      toolsDescription: "Fixture tools",
      phone: "+254712345678",
      deliveryMinutes: "60",
      [`rate_${ID}`]: "100",
    },
  ],
  ["withdraw", "buyer", () => seller.withdrawApplicationAction(), {}],
  ["propose rate", "seller", seller.proposeRateAction, { serviceTypeId: ID, rate: "100" }],
  ["set delivery time", "seller", seller.setDeliveryTimeAction, { deliveryMinutes: "60" }],
  [
    "place order",
    "buyer",
    ordering.placeOrderAction,
    { uploadId: ID, priceId: ID, exchangeRateId: "1" },
  ],
  ["cancel order", "buyer", ordering.cancelOrderAction, { orderId: ID }],
  [
    "set buyer price",
    "admin",
    pricing.setBuyerPriceAction,
    { serviceTypeId: ID, turnaroundMinutes: "60", price: "300" },
  ],
  ["withdraw price", "admin", pricing.retireBuyerPriceAction, { priceId: ID }],
  ["set exchange rate", "admin", pricing.setExchangeRateAction, { kesPerUsdt: "129.5" }],
  [
    "set payment method",
    "admin",
    pricing.setPaymentMethodAction,
    { currency: "KES", name: "Fixture", receiver: "fixture-receiver" },
  ],
  ["remove payment method", "admin", pricing.retirePaymentMethodAction, { methodId: ID }],
  [
    "submit payment",
    "buyer",
    payments.submitPaymentAction,
    { orderId: ID, requestId: ID, transactionId: "FIXTURE-TX-1" },
  ],
  ["withdraw payment", "buyer", payments.withdrawPaymentAction, { orderId: ID, paymentId: ID }],
  ["apply credit", "buyer", payments.applyCreditAction, { orderId: ID, amountCents: "100" }],
  [
    "confirm payment from a record",
    "admin",
    finance.confirmFromRecordAction,
    { paymentId: ID },
  ],
  [
    "confirm payment by hand",
    "admin",
    finance.confirmPaymentAction,
    {
      paymentId: ID,
      currency: "KES",
      amount: "259",
      receiverChoice: "expected",
      expectedReceiver: "fixture-receiver",
      paidAt: "2026-11-29T12:00",
    },
  ],
  [
    "reject payment",
    "admin",
    finance.rejectPaymentAction,
    { paymentId: ID, reason: "Fixture reason" },
  ],
  [
    "close mismatch",
    "admin",
    finance.dismissMismatchAction,
    { paymentId: ID, note: "Fixture reason" },
  ],
  [
    "credit a record",
    "admin",
    finance.creditRecordAction,
    { recordId: ID, buyerId: ID, note: "Fixture reason" },
  ],
  [
    "record a receipt",
    "admin",
    finance.recordReceiptAction,
    {
      buyerId: ID,
      transactionId: "FIXTURE-TX-2",
      currency: "KES",
      amount: "100",
      receiver: "fixture-receiver",
      paidAt: "2026-11-29T12:00",
      note: "Fixture reason",
    },
  ],
  [
    "adjust credit",
    "admin",
    finance.adjustCreditAction,
    { buyerId: ID, requestId: ID, direction: "add", amount: "10", note: "Fixture reason" },
  ],
  [
    "record cash refund",
    "admin",
    finance.recordCashRefundAction,
    {
      buyerId: ID,
      requestId: ID,
      amount: "10",
      method: "mpesa",
      reference: "FIXTURE-REF",
      note: "Fixture reason",
    },
  ],
  [
    "cancel an order as administrator",
    "admin",
    finance.adminCancelOrderAction,
    { orderId: ID, reason: "Fixture reason" },
  ],
  ["book a job", "seller", booking.bookJobAction, { orderId: ID, rateId: ID, minutes: "60" }],
  ["open booking", "admin", booking.setBookingAction, { open: "true" }],
  [
    "release a checker",
    "admin",
    booking.releaseOrderAction,
    { orderId: ID, note: "Fixture reason" },
  ],
  [
    "record a file scan",
    "admin",
    booking.recordScanAction,
    { orderId: ID, documentId: ID, result: "clean", note: "Fixture reason" },
  ],
];

beforeEach(() => {
  vi.clearAllMocks();
  rpc.mockResolvedValue({ data: ID, error: null });
  auth.signOut.mockResolvedValue({ error: null });
});

describe.each(ACTIONS)("%s", (_, required, action, fields) => {
  const run = () =>
    action(idleState, form(fields)).then(
      (state) => state.status,
      (error: Error) => error.message,
    );

  it.each(([null, "buyer", "seller", "admin"] as const).filter((role) => role !== required))(
    "does nothing for %j",
    async (role) => {
      signedInAs(role);
      expect(await run()).toBe(`redirect:${role ? `/${role}` : "/login"}`);
      expect(rpc).not.toHaveBeenCalled();
    },
  );

  it("does nothing for a suspended account", async () => {
    signedInAs(required, "suspended");
    expect(await run()).toBe("redirect:/account-suspended");
    expect(rpc).not.toHaveBeenCalled();
  });

  it(`calls the database for an active ${required}`, async () => {
    signedInAs(required);
    await run();
    expect(rpc).toHaveBeenCalledOnce();
  });
});

describe("order prices", () => {
  it("never come from the browser", async () => {
    signedInAs("buyer");
    await ordering
      .placeOrderAction(
        idleState,
        form({
          uploadId: ID,
          priceId: ID,
          exchangeRateId: "7",
          price: "1",
          priceKesCents: "1",
          buyerId: "someone-else",
          requiresScreenshot: "on",
        }),
      )
      .catch(() => undefined);
    expect(rpc).toHaveBeenCalledWith("place_order", {
      p_upload_id: ID,
      p_price_id: ID,
      p_exchange_rate_id: 7,
      p_requires_screenshot: true,
      p_evidence_note: "",
    });
  });
});

describe("booking requests", () => {
  const fields = { orderId: ID, rateId: ID, minutes: "90" };

  it("send only the order, the rate seen and the time promised", async () => {
    signedInAs("seller");
    await booking
      .bookJobAction(
        idleState,
        form({ ...fields, earnings: "999999", sellerId: "someone-else" }),
      )
      .catch(() => undefined);
    expect(rpc).toHaveBeenCalledWith("book_order", {
      p_order_id: ID,
      p_rate_id: ID,
      p_delivery_minutes: 90,
    });
  });

  it("apply passed deadlines before booking, for checkers only", async () => {
    signedInAs("buyer");
    await booking.bookJobAction(idleState, form(fields)).catch(() => undefined);
    expect(runDeadlineSweep).not.toHaveBeenCalled();
    signedInAs("seller");
    await booking.bookJobAction(idleState, form(fields)).catch(() => undefined);
    expect(runDeadlineSweep).toHaveBeenCalledOnce();
  });

  it("explain a refusal without leaving the list", async () => {
    signedInAs("seller");
    rpc.mockResolvedValue({
      data: null,
      error: { code: "DC409", message: "This job is no longer available to you" },
    });
    await expect(booking.bookJobAction(idleState, form(fields))).resolves.toMatchObject({
      status: "error",
      message: "This job is no longer available to you",
    });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it.each(["", "4", "abc", "20000", "30.5"])("reject the time %j", async (minutes) => {
    signedInAs("seller");
    await expect(
      booking.bookJobAction(idleState, form({ ...fields, minutes })),
    ).resolves.toMatchObject({ status: "error" });
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("database refusals", () => {
  it("shows the database's message to the person", async () => {
    signedInAs("seller");
    rpc.mockResolvedValue({
      data: null,
      error: { code: "DC403", message: "Only an approved, active checker can do this" },
    });
    await expect(
      seller.setDeliveryTimeAction(idleState, form({ deliveryMinutes: "60" })),
    ).resolves.toMatchObject({
      status: "error",
      message: "Only an approved, active checker can do this",
    });
  });
});

describe("phone sign-in", () => {
  const code = form({ phone: "+254712345678", code: "123456", purpose: "recovery" });

  beforeEach(() => {
    vi.stubEnv("PHONE_AUTH_ENABLED", "true");
    signedInAs("buyer");
  });

  it("is refused by the server while switched off", async () => {
    vi.stubEnv("PHONE_AUTH_ENABLED", "false");
    await expect(accounts.verifyPhoneCodeAction(idleState, code)).resolves.toMatchObject({
      status: "error",
    });
    await accounts.signInAction(
      idleState,
      form({ identifier: "0712345678", password: "abcdefgh12" }),
    );
    expect(auth.verifyOtp).not.toHaveBeenCalled();
    expect(auth.signInWithPassword).not.toHaveBeenCalled();
  });

  it("never creates an account, or reveals one, when resetting a password", async () => {
    const answer = () =>
      accounts.requestPasswordResetAction(idleState, form({ identifier: "0712345678" }));
    auth.signInWithOtp.mockResolvedValue({ error: null });
    const known = await answer();
    auth.signInWithOtp.mockResolvedValue({ error: { code: "otp_disabled" } });
    expect(await answer()).toEqual(known);
    expect(auth.signInWithOtp).toHaveBeenCalledWith({
      phone: "+254712345678",
      options: { shouldCreateUser: false },
    });
  });

  it("allows a password reset only after a correct code", async () => {
    auth.verifyOtp.mockResolvedValue({ data: { user: null }, error: { code: "otp_expired" } });
    await expect(accounts.verifyPhoneCodeAction(idleState, code)).resolves.toMatchObject({
      status: "error",
    });
    expect(grantPasswordRecovery).not.toHaveBeenCalled();

    auth.verifyOtp.mockResolvedValue({ data: { user: { id: "user-1" } }, error: null });
    await expect(accounts.verifyPhoneCodeAction(idleState, code)).rejects.toThrow(
      "redirect:/reset-password",
    );
    expect(grantPasswordRecovery).toHaveBeenCalledWith("user-1");
  });
});

describe("changing a password", () => {
  const fields = {
    currentPassword: "oldpassword1",
    password: "newpassword1",
    confirmPassword: "newpassword1",
  };

  beforeEach(() => signedInAs("buyer"));

  it("changes nothing when the current password is wrong", async () => {
    auth.signInWithPassword.mockResolvedValue({ error: { code: "invalid_credentials" } });
    const state = await accounts.changePasswordAction(idleState, form(fields));
    expect(state.fieldErrors?.currentPassword).toBeDefined();
    expect(JSON.stringify(state)).not.toMatch(/password1/);
    expect(auth.updateUser).not.toHaveBeenCalled();
  });

  it("updates, signs out other devices and records it", async () => {
    auth.signInWithPassword.mockResolvedValue({ error: null });
    auth.updateUser.mockResolvedValue({ error: null });
    await expect(accounts.changePasswordAction(idleState, form(fields))).resolves.toMatchObject({
      status: "success",
    });
    expect(auth.signOut).toHaveBeenCalledWith({ scope: "others" });
    expect(recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "auth.password_changed", actorId: "user-1" }),
    );
  });
});
