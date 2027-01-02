import { ContactLine,LegalPage,operator } from "@/features/legal/legal-page";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Privacy policy" };

export default function PrivacyPage() {
  const { name } = operator();
  const days = process.env.DOCUMENT_RETENTION_DAYS?.trim() || "90";
  const keepsForever = days === "0";
  return (
    <LegalPage title="Privacy policy" updated="6 December 2026">
      <p>
        This policy explains what personal information {name} collects through Academic Tools Hub, why, who
        sees it and how long it is kept.
      </p>

      <h2>What we collect</h2>
      <ul>
        <li>Account details: name, email address, phone number and your sign-in credentials.</li>
        <li>
          Orders: the documents you upload, the check you choose, your deadline, reports and
          messages.
        </li>
        <li>
          Payments: amounts, transaction IDs, payment times and any screenshot you attach. We do not
          store card numbers.
        </li>
        <li>Checkers: application details, rates, performance, earnings and payouts.</li>
        <li>
          Technical records: security and audit logs, error logs and Telegram chat IDs of checkers who
          connect Telegram.
        </li>
      </ul>

      <h2>Why we use it</h2>
      <ul>
        <li>To run orders: store your document, match it to a checker and deliver reports.</li>
        <li>To verify payments, keep accounts and prevent fraud and duplicate payments.</li>
        <li>To resolve disputes and keep the service safe.</li>
        <li>To send notices about your orders by email, and to checkers by Telegram.</li>
      </ul>

      <h2>Who sees your information</h2>
      <ul>
        <li>
          <strong>The assigned checker</strong> sees your document and order chat, and only for
          the job they booked. They never see your name, price or payment details.
        </li>
        <li>
          <strong>Buyers</strong> never see a checker&apos;s rates or earnings, and see only the
          checker&apos;s work on their own order.
        </li>
        <li>
          <strong>Administrators</strong> can see orders, payments, files and chats as needed to run
          the service. Reading a chat is recorded.
        </li>
        <li>
          <strong>Service providers</strong> process data for us: our database and file storage host
          (Google Firebase: Firestore, Cloud Storage and Authentication), email delivery, Telegram (checker notices and administrator alerts) and the
          payment provider used to verify payments.
        </li>
        <li>We disclose information if the law requires it.</li>
      </ul>

      <h2>How we protect it</h2>
      <p>
        Documents and reports are kept in private storage and are reached only through short-lived
        links after we check you are allowed to see them. Access is limited by role in the
        application and in the database. Uploaded files are checked before use. No system is
        perfectly secure, and we cannot promise it.
      </p>

      <h2>How long we keep it</h2>
      <ul>
        <li>
          Stored files (documents, reports and chat attachments):{" "}
          {keepsForever
            ? "kept until you ask us to remove them."
            : `removed ${days} days after the order completes or is cancelled, unless a claim is open.`}
        </li>
        <li>
          Order records, payment records, the financial ledger and audit logs are kept as
          accounting and security records and are not deleted when files are removed.
        </li>
        <li>
          Live chat on the Contact us page is deleted after 90 days without a new message.
        </li>
        <li>
          Homework help requests (your file, notes and chat) are visible only to you and our team.
          They are deleted after 30 days without activity. If you paid for a request, we keep only
          the amount, payment method, transaction ID and dates, as an accounting record.
        </li>
        <li>Account details are kept while your account exists.</li>
      </ul>

      <h2>AI services</h2>
      <p>
        If you subscribe to an AI service, the text you write in a chat is sent to our AI provider so
        it can produce an answer. Your chats are visible only to your own account. We do not read
        them, and administrators have no screen that shows them. Each message is deleted from our
        system 24 hours after it is written, and you can delete a chat sooner. We keep only counts
        of how many messages you used, and the number of tokens the provider reports, so your plan
        and our costs can be measured.
      </p>
      <p>
        Deletion has limits. The 24 hours applies to our own database. Copies in our database
        backups are removed when those backups expire, and the provider handles the text you send
        under its own terms and privacy policy, including how long it keeps it. These services are
        shared between customers. Do not enter passwords, payment details or other people&apos;s
        personal information, and delete your files from any tool when you have finished.
      </p>

      <h2>Your choices</h2>
      <p>
        You can ask to see, correct or delete your personal information, subject to the records we
        must keep. Write to <ContactLine />. We will tell you what we can and cannot remove and why.
      </p>

      <h2>Children</h2>
      <p>Academic Tools Hub is not for people under 18.</p>

      <h2>Changes</h2>
      <p>We will show the date above when this policy changes.</p>
    </LegalPage>
  );
}
