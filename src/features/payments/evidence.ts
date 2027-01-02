/** Result of checking a payment screenshot after the browser sent it. */
export type EvidenceOutcome = { accepted: true } | { accepted: false; reason: string };
