import { ContactLine, LegalPage, operator } from "@/features/legal/legal-page";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Terms of service" };

export default function TermsPage() {
  const { name } = operator();
  return (
    <LegalPage title="Terms of service" updated="6 December 2026">
      <p>
        These terms apply when you use Academic Tools Hub, run by {name} (&ldquo;we&rdquo;). By creating an
        account you agree to them.
      </p>

      <h2>What Academic Tools Hub is</h2>
      <p>
        Academic Tools Hub is a managed marketplace. Buyers order AI-writing and similarity reports for a
        document. Independent checkers, approved by us, prepare the reports. We set prices, approve
        checkers, verify payments, hold funds, handle disputes and pay checkers. We are not
        affiliated with the makers of any checking tool, and checkers are not our employees.
      </p>

      <h2>Reports are indicators, not proof</h2>
      <p>
        AI-detection and similarity scores are estimates. They can be wrong. They are not proof of
        authorship, plagiarism or misconduct, and you must not present them as such. You are
        responsible for how you use a report.
      </p>

      <h2>Accounts</h2>
      <ul>
        <li>You must give accurate details and keep your sign-in secure.</li>
        <li>One person, one account. Do not share access.</li>
        <li>We may suspend an account that breaks these terms or puts others at risk.</li>
      </ul>

      <h2>Buyers</h2>
      <ul>
        <li>You must have the right to upload the document and share it with a checker.</li>
        <li>
          Prices are shown in KES with the USDT equivalent at our exchange rate on the order. A
          file is released to checkers only after we verify your payment, or under pay later that
          we have approved.
        </li>
        <li>
          Pay later is a privilege we may grant to repeat buyers. Up to five orders may be unpaid at
          a time. Payment is due one hour after delivery. Late payment suspends pay later, and we
          may revoke it at any time.
        </li>
        <li>
          You have 30 minutes after delivery to report a problem. If none is reported, the order is
          complete.
        </li>
        <li>
          A screenshot is only supporting evidence. A payment counts only when the transaction ID,
          amount, currency, receiver and time match the payment provider&apos;s record. Each
          transaction ID can be used for one order once.
        </li>
      </ul>

      <h2>Checkers</h2>
      <ul>
        <li>You must be approved by us and keep your account in good standing.</li>
        <li>
          You may not hold more than two active jobs, and you must deliver every required report
          and screenshot by your agreed time. Missing deadlines affects your account; three missed
          deadlines in one day suspends it.
        </li>
        <li>
          Documents are confidential. You may use a document only to prepare the requested report.
          You must not copy, keep, share, publish or train on it. Leaking a document or delivering a
          fake or edited report leads to suspension and may lead to legal action.
        </li>
        <li>
          You earn the amount agreed when you booked the job once the order completes, even if the
          buyer has not yet paid. We may hold earnings during a serious claim.
        </li>
        <li>Chat is for the job only. Do not share contact details or links.</li>
      </ul>

      <h2>Messages and monitoring</h2>
      <p>
        Order chat is private to the buyer and the assigned checker, but our administrators may
        read it to resolve problems, prevent abuse and enforce these terms. Contact details and
        external links are blocked or flagged.
      </p>

      <h2>Disputes</h2>
      <p>
        If a report is wrong or incomplete the checker has 30 minutes to correct it or disagree.
        We decide unresolved cases. Serious claims, such as fake reports or leaks, are reviewed by
        an administrator, the checker&apos;s payment may be held and the checker may be suspended
        during review. Our decision on refunds and credit is described in the refund policy.
      </p>

      <h2>AI services</h2>
      <ul>
        <li>
          AI services are tools Academic Tools Hub runs for you. Each plan gives you a set number of messages
          for a set time. Unused messages do not carry over.
        </li>
        <li>
          Answers can be wrong or incomplete. Check facts, sources and anything you rely on. An AI
          answer, including any AI detection result, is not proof of who wrote a text.
        </li>
        <li>
          Each message is deleted automatically 24 hours after it is written. Copy what you want to
          keep before then. We cannot recover deleted chats.
        </li>
        <li>
          You are responsible for how you use the answers, including following the rules of your
          school, employer or publisher.
        </li>
        <li>
          Do not use the services to break the law, to harm others, to create deceptive content, or
          to share your access with other people. We may end a subscription that is used this way.
        </li>
        <li>
          Academic Tools Hub is not affiliated with, or endorsed by, any AI provider, writing tool or
          similarity checker.
        </li>
      </ul>

      <h2>Prohibited use</h2>
      <ul>
        <li>Uploading unlawful content or content you have no right to share.</li>
        <li>Trying to access another person&apos;s files, chats, reports or prices.</li>
        <li>Using the site to harass, defraud or misrepresent a report.</li>
        <li>Reusing a payment, forging payment evidence or interfering with the service.</li>
      </ul>

      <h2>Availability and liability</h2>
      <p>
        We work to deliver on time but cannot guarantee it. If no checker delivers before your
        deadline, we cancel the order and credit you in full. To the extent the law allows, our
        liability for any claim about an order is limited to the amount you paid for that order.
        Nothing here limits liability that cannot lawfully be limited.
      </p>

      <h2>Changes and contact</h2>
      <p>
        We may update these terms and will show the date above. Continuing to use the site means
        you accept the update. Questions: <ContactLine />.
      </p>
    </LegalPage>
  );
}
