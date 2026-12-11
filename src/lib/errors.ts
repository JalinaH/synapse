/**
 * An error whose message is safe and useful to show to the user, such as a
 * plan limit. Any other error is logged on the server and replaced with a
 * generic message, so database, SDK and internal details never reach the
 * browser.
 */
export class UserFacingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UserFacingError";
  }
}

// Raised by the consume_credits database function; the text is written for
// users ("Monthly AI credit limit (1000) reached. Upgrade plan.").
const CREDIT_LIMIT_MARKER = "Monthly AI credit limit";

export function isUserFacingError(error: unknown): error is Error {
  if (error instanceof UserFacingError) return true;
  return error instanceof Error && error.message.includes(CREDIT_LIMIT_MARKER);
}

/** Returns a message safe to send to the client, logging anything internal. */
export function toUserMessage(error: unknown, fallback: string, context?: string) {
  if (isUserFacingError(error)) return error.message;
  console.error(context ? `${context}:` : "Action failed:", error);
  return fallback;
}
