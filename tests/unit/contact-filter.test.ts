import { describe, expect, it } from "vitest";

import { contactFlag, contactProblem } from "@/lib/contact-filter";

describe("contactProblem", () => {
  it.each([
    ["write to me at jane.doe@gmail.com", "an email address"],
    ["jane at gmail", "an email address"],
    ["jane (at) example (dot) com", "an email address"],
    ["see https://example.org/x", "a link or web address"],
    ["go to mysite.com today", "a link or web address"],
    ["call 0712 345 678", "a phone number"],
    ["+254 712-345-678", "a phone number"],
    ["712345678", "a phone number"],
    ["zero seven one two three four five six seven", "a phone number"],
    ["find me @jane_writes", "a social media name"],
    ["call\u200B0712345678", "a phone number"],
  ])("blocks %s", (text, why) => expect(contactProblem(text)).toBe(why));

  it.each(["The AI score is 12% and similarity is 8%.", "Please re-check page 3", "Order DC-1042 is ready", "I paid 1500 yesterday", ""])(
    "allows %s",
    (text) => expect(contactProblem(text)).toBeNull(),
  );
  it("handles null", () => expect(contactProblem(null)).toBeNull());
});

describe("contactFlag", () => {
  it("flags off-platform contact and payment talk", () => {
    expect(contactFlag("Send it on WhatsApp please")).toMatch(/outside the platform/);
    expect(contactFlag("pay me by m-pesa")).toMatch(/outside the platform/);
    expect(contactFlag("The report is attached")).toBeNull();
  });
});
