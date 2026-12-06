import { ContactLine, LegalPage } from "@/features/legal/legal-page";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Refund policy" };

export default function RefundsPage() {
  return (
    <LegalPage title="Refund policy" updated="6 December 2026">
      <p>
        This policy says what happens to your money when an order is cancelled or a report is
        wrong. Every amount is recorded in a ledger that is never edited; corrections are added as
        new entries.
      </p>

      <h2>Cancelled orders become website credit</h2>
      <ul>
        <li>
          If no checker delivers a complete set of reports before your deadline, we cancel the
          order and add the full amount you paid to your website credit, automatically.
        </li>
        <li>If we cancel a paid order for any other reason, you also receive full credit.</li>
        <li>
          Credit can pay for any later order. It is shown on your Payments page and is applied when
          you choose.
        </li>
      </ul>

      <h2>Cash refunds</h2>
      <p>
        Credit is the normal remedy. If you want your credit returned as money, ask the
        administrator at <ContactLine />. Cash refunds are decided and paid by hand, recorded in the
        ledger and removed from your credit. We may need your original payment details.
      </p>

      <h2>Pay-later orders</h2>
      <p>
        If a pay-later order is cancelled you owe nothing for it. If it was delivered, payment is
        due within one hour of delivery. Pay-later orders that stay unpaid suspend pay later.
      </p>

      <h2>When a report is wrong</h2>
      <ul>
        <li>You have 30 minutes after delivery to report a problem.</li>
        <li>The checker then has 30 minutes to correct the report or disagree.</li>
        <li>
          If they disagree, or you still dispute the result, an administrator reviews it and may
          reject the claim, send it back for correction, or cancel the order with credit or refund.
        </li>
        <li>After the 30 minutes without a problem the order is complete and is not refundable.</li>
      </ul>

      <h2>Payments that do not match</h2>
      <p>
        A payment that does not match our provider record by transaction ID, amount, currency,
        receiver and time does not release your order. Send the details to <ContactLine />. We
        investigate, and a confirmed overpayment or late payment is credited to you. A transaction
        ID that has already been used for another order cannot be used again.
      </p>

      <h2>AI subscriptions</h2>
      <p>
        A plan is paid from your website credit. If the AI service fails to answer, that message is
        not counted. If a plan is cancelled by us before it ends, or you were charged in error, write
        to <ContactLine /> and the unused part is returned as website credit. Messages already used
        are not refunded.
      </p>

      <h2>What is not refunded</h2>
      <ul>
        <li>Completed orders where no problem was reported in time.</li>
        <li>
          Disagreement with a score: AI and similarity results are estimates, and a result you did
          not expect is not by itself a fault in the report.
        </li>
        <li>Fees charged by your payment provider or network.</li>
      </ul>
    </LegalPage>
  );
}
