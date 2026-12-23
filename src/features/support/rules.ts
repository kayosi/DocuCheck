import { z } from "zod";

export const MAX_SUPPORT_MESSAGE = 2000;
export const SUPPORT_COOKIE = "support_key";
/** How long a visitor's chat is remembered on their device. */
export const SUPPORT_COOKIE_DAYS = 30;

export const supportMessageSchema = z.object({
  name: z
    .string({ error: "Enter your name" })
    .trim()
    .min(1, "Enter your name")
    .max(80, "Use 80 characters or fewer"),
  body: z
    .string({ error: "Write a message" })
    .trim()
    .min(1, "Write a message")
    .max(MAX_SUPPORT_MESSAGE, `Use ${MAX_SUPPORT_MESSAGE} characters or fewer`),
});

export const adminReplySchema = z.object({
  conversationId: z.uuid({ error: "Invalid identifier" }),
  body: supportMessageSchema.shape.body,
});

export type SupportMessage = {
  id: string;
  fromAdmin: boolean;
  body: string;
  createdAt: string;
};
