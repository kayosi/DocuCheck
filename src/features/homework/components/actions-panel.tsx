"use client";

import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { TextAreaField, TextField } from "@/components/ui/field";

import {
  acceptHomeworkPriceAction,
  closeHomeworkAction,
  confirmHomeworkPaymentAction,
  offerHomeworkPriceAction,
  reportHomeworkPaymentAction,
  sendHomeworkMessageAction,
} from "../actions";
import { formatAmount, MAX_MESSAGE } from "../rules";

type Props = {
  side: "buyer" | "admin";
  id: string;
  status: string;
  currency: string;
  /** The newest price offer, and who made it. */
  latestOffer: { cents: number; fromAdmin: boolean } | null;
  agreedCents: number | null;
  /** What the buyer said they paid with, to check against. */
  claim: { method: string; reference: string } | null;
  /** Where to pay: shown to the buyer once a price is agreed. */
  paymentInfo?: ReactNode;
};

/** Everything a person can do on a request, for either side. */
export function HomeworkActions(props: Props) {
  const { side, id, status, currency, latestOffer, agreedCents, claim } = props;
  const router = useRouter();
  const [body, setBody] = useState("");
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState(claim?.method ?? "Binance Pay");
  const [reference, setReference] = useState(claim?.reference ?? "");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function run(work: () => Promise<{ ok: boolean; message?: string }>, after?: () => void) {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const result = await work();
      if (!result.ok) return setProblem(result.message ?? "That did not work. Try again.");
      after?.();
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  const live = status === "open" || status === "agreed" || status === "paid";
  const canAccept = status === "open" && latestOffer !== null && latestOffer.fromAdmin === (side === "buyer");

  return (
    <div className="space-y-6">
      {problem ? <Alert tone="danger">{problem}</Alert> : null}

      {status === "open" ? (
        <div className="space-y-3 rounded-surface border border-line p-4">
          <h3 className="font-semibold">Price</h3>
          {canAccept ? (
            <div className="flex flex-wrap items-center gap-3">
              <p>
                {side === "buyer" ? "We offered" : "The client offered"}{" "}
                <strong>{formatAmount(latestOffer.cents, currency)}</strong>.
              </p>
              <Button
                disabled={busy}
                onClick={() => run(() => acceptHomeworkPriceAction(side, id))}
              >
                Accept this price
              </Button>
            </div>
          ) : latestOffer ? (
            <p className="text-sm text-ink-muted">
              Your offer of {formatAmount(latestOffer.cents, currency)} is waiting for an answer.
            </p>
          ) : (
            <p className="text-sm text-ink-muted">No price has been named yet.</p>
          )}
          <div className="flex flex-wrap items-end gap-3">
            <TextField
              label={`Name a ${side === "admin" ? "price" : "different price"} (${currency})`}
              inputMode="decimal"
              autoComplete="off"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
            <Button
              variant="secondary"
              disabled={busy || amount.trim() === ""}
              onClick={() =>
                run(() => offerHomeworkPriceAction(side, { id, amount }), () => setAmount(""))
              }
            >
              Send price offer
            </Button>
          </div>
        </div>
      ) : null}

      {status === "agreed" && agreedCents !== null ? (
        <div className="space-y-3 rounded-surface border border-line p-4">
          <h3 className="font-semibold">
            {side === "buyer" ? "Pay" : "Check the payment"} {formatAmount(agreedCents, currency)}
          </h3>
          {side === "buyer" ? (
            <>
              {props.paymentInfo}
              <p className="text-sm text-ink-muted">
                After you pay, enter how you paid and the transaction ID. We check it ourselves and
                confirm here.
              </p>
            </>
          ) : claim ? (
            <p className="text-sm">
              The client reports {claim.method}, ID <span className="break-all">{claim.reference}</span>.
              Check that the money arrived before you confirm.
            </p>
          ) : (
            <p className="text-sm text-ink-muted">The client has not reported a payment yet.</p>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <TextField label="Paid with" value={method} onChange={(e) => setMethod(e.target.value)} maxLength={40} />
            <TextField
              label="Transaction or order ID"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              maxLength={100}
              autoComplete="off"
            />
          </div>
          <TextField
            label="Note (optional)"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={500}
          />
          <Button
            disabled={busy || method.trim() === "" || reference.trim() === ""}
            onClick={() =>
              run(() =>
                side === "buyer"
                  ? reportHomeworkPaymentAction({ id, method, reference, note })
                  : confirmHomeworkPaymentAction({ id, method, reference, note }),
              )
            }
          >
            {side === "buyer" ? "I have paid" : "Confirm payment received"}
          </Button>
        </div>
      ) : null}

      {live ? (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (body.trim() !== "") {
              void run(() => sendHomeworkMessageAction(side, { id, body }), () => setBody(""));
            }
          }}
        >
          <TextAreaField
            label="Message"
            rows={3}
            maxLength={MAX_MESSAGE}
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
          <div className="flex flex-wrap gap-3">
            <Button type="submit" disabled={busy || body.trim() === ""}>
              Send message
            </Button>
            {status !== "paid" ? (
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => run(() => closeHomeworkAction(side, id))}
              >
                {side === "buyer" ? "Cancel request" : "Close request"}
              </Button>
            ) : null}
          </div>
        </form>
      ) : (
        <p className="text-sm text-ink-muted">This request is closed.</p>
      )}
    </div>
  );
}
