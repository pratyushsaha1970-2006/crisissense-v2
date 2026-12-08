// Classifies Gemini errors (timeout, 429, 503, schema or thinking rejection) and formats
// them for logs with the API key redacted.

const MAX_LOGGED_ERROR_CHARS = 200;

/** HTTP status attached to an SDK error, if any. */
export function getHttpStatus(err: unknown): number | undefined {
  if (
    typeof err === "object" &&
    err !== null &&
    "status" in err &&
    typeof err.status === "number"
  ) {
    return err.status;
  }
  return undefined;
}

function getErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function hasTrueFlag(err: unknown, flag: "isAttemptTimeout" | "isRateLimitFailFast"): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    flag in err &&
    (err as Record<string, unknown>)[flag] === true
  );
}

/** Error for an aborted request: the abort reason when it is an Error, else a budget error. */
export function abortError(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new Error("Request budget exceeded");
}

/** True for client-side timeouts and aborts. */
export function isTimeoutError(err: unknown): boolean {
  if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) {
    return true;
  }
  const msg = getErrorMessage(err).toLowerCase();
  return msg.includes("timed out") || msg.includes("timeout");
}

/** True when our own per-attempt timer fired, or the error otherwise looks like a timeout. */
export function isAttemptTimeout(err: unknown): boolean {
  return hasTrueFlag(err, "isAttemptTimeout") || isTimeoutError(err);
}

/** True for HTTP 429 / RESOURCE_EXHAUSTED. */
export function isRateLimitError(err: unknown): boolean {
  if (getHttpStatus(err) === 429) {
    return true;
  }
  return getErrorMessage(err).toUpperCase().includes("RESOURCE_EXHAUSTED");
}

/** True when the caller should stop trying AI for now because every model is rate limited. */
export function isRateLimitFailFastError(err: unknown): boolean {
  return isRateLimitError(err) || hasTrueFlag(err, "isRateLimitFailFast");
}

/**
 * True when an error should count against the circuit breaker: timeouts, 5xx and unknown
 * errors. Rate limits never trip the breaker (they are a quota problem, not an outage).
 */
export function isBreakerFailureError(err: unknown): boolean {
  if (isRateLimitFailFastError(err)) {
    return false;
  }
  if (isAttemptTimeout(err)) {
    return true;
  }
  const status = getHttpStatus(err);
  return status === undefined || status >= 500;
}

/** True for HTTP 503 / UNAVAILABLE (model overloaded). */
export function isUnavailableError(err: unknown): boolean {
  if (getHttpStatus(err) === 503) {
    return true;
  }
  return getErrorMessage(err).toUpperCase().includes("UNAVAILABLE");
}

/** True when the model rejected the JSON response schema (HTTP 400 mentioning "schema"). */
export function isSchemaRejectionError(err: unknown): boolean {
  return getHttpStatus(err) === 400 && getErrorMessage(err).toLowerCase().includes("schema");
}

/** True when the model rejected the thinking config (HTTP 400 mentioning "thinking"). */
export function isThinkingRejectionError(err: unknown): boolean {
  return getHttpStatus(err) === 400 && getErrorMessage(err).toLowerCase().includes("thinking");
}

function redactErrorMessage(err: unknown, apiKey: string): string {
  const raw = getErrorMessage(err);
  const redacted = apiKey.length > 0 ? raw.split(apiKey).join("[REDACTED]") : raw;
  return redacted.replace(/\s+/g, " ").trim().slice(0, MAX_LOGGED_ERROR_CHARS);
}

/** Short, key-free reason for the warning log of a failed attempt. */
export function formatAttemptReason(err: unknown, timedOut: boolean, apiKey: string): string {
  if (timedOut || isTimeoutError(err)) {
    return "timeout";
  }
  const status = getHttpStatus(err);
  const name = err instanceof Error ? err.name : typeof err;
  const msg = redactErrorMessage(err, apiKey);
  if (status !== undefined) {
    return `status=${status} ${msg}`.trim();
  }
  return `${name} ${msg}`.trim();
}
