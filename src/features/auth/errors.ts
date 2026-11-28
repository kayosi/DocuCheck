/** Messages for authentication failures that never reveal whether an account exists. */
export function authErrorMessage(
  code: string | undefined,
  method: "email" | "phone" = "email",
): string {
  switch (code) {
    case "invalid_credentials":
      return method === "phone"
        ? "Phone number or password is incorrect."
        : "Email or password is incorrect.";
    case "email_not_confirmed":
      return "Confirm your email address first. Check your inbox for the link.";
    case "otp_expired":
      return "That code is incorrect or has expired.";
    case "sms_send_failed":
    case "phone_provider_disabled":
    case "otp_disabled":
      return "We could not send a text message. Use an email address or try again later.";
    case "over_request_rate_limit":
    case "over_email_send_rate_limit":
    case "over_sms_send_rate_limit":
      return "Too many attempts. Wait a few minutes and try again.";
    case "weak_password":
      return "Choose a stronger password.";
    case "same_password":
      return "Choose a password you have not used for this account.";
    case "reauthentication_needed":
      return "Request a new password reset link and try again.";
    case "signup_disabled":
      return "New accounts are not being accepted right now.";
    case "user_banned":
      return "This account cannot sign in. Contact support.";
    default:
      return "We could not complete that request. Try again.";
  }
}
