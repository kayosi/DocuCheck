// Keeps contact details and off-platform payment out of messages, notes and
// claims. A port of private.contact_problem and private.contact_flag, so the
// same text is judged the same way on either backend.

const WORD = "(zero|oh|one|two|three|four|five|six|seven|eight|nine|sifuri|moja|mbili|tatu|nne|tano|sita|saba|nane|tisa)";

/** What a message must not contain ("an email address", ...), or null when it is fine. */
export function contactProblem(text: string | null | undefined): string | null {
  // Invisible characters used to split a number or an address.
  const plain = (text ?? "").toLowerCase().replace(/[\u00AD\u200B\u200C\u200D\u2060\uFEFF]/g, "");
  // Digits separated by spacing or punctuation read as one number.
  const joined = plain.replace(/([0-9])[ \t\r\n().*_/-]+(?=[0-9])/g, "$1");

  if (
    /[a-z0-9._%+-]+\s*(@|\(\s*at\s*\)|\[\s*at\s*\])\s*[a-z0-9-]+\s*(\.|\(\s*dot\s*\)|\[\s*dot\s*\]|\sdot\s)\s*[a-z]{2,}/.test(plain) ||
    /[a-z0-9._-]+\s+at\s+(gmail|yahoo|outlook|hotmail|icloud|protonmail)\b/.test(plain)
  ) {
    return "an email address";
  }
  if (
    /(https?:\/\/|www\.)\S/.test(plain) ||
    /\b[a-z0-9-]+\.(com|net|org|ke|io|co|me|ly|info|biz|app|link|xyz|online|site|gg)\b/.test(plain) ||
    /[a-z0-9-]+\s*(\(dot\)|\[dot\]|\sdot\s)\s*(com|net|org)\b/.test(plain)
  ) {
    return "a link or web address";
  }
  if (
    /(^|[^0-9])(\+?254|0)[17][0-9]{8}($|[^0-9])/.test(joined) ||
    /(^|[^0-9])[17][0-9]{8}($|[^0-9])/.test(joined) ||
    /\+[0-9]{9,15}/.test(joined) ||
    new RegExp(`(${WORD}[\\s,.-]+){6,}${WORD}`).test(plain)
  ) {
    return "a phone number";
  }
  if (/(^|\s)@[a-z][a-z0-9_.]{3,}/.test(plain)) return "a social media name";
  return null;
}

/** A message that is delivered but shown to the administrator. */
export function contactFlag(text: string | null | undefined): string | null {
  return /\b(whats\s*app|telegram|instagram|facebook|tiktok|snapchat|skype|m-?pesa|paypal|paybill|till number|call me|text me|dm me|inbox me|pay me)\b/.test(
    (text ?? "").toLowerCase(),
  )
    ? "Mentions contact or payment outside the platform"
    : null;
}
