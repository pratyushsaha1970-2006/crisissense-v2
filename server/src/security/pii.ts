const URL_REGEX = /\b(?:https?:\/\/|www\.)[^\s<>()"']+/gi;
const EMAIL_REGEX = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const UPI_REGEX = /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._-]{2,}@[A-Za-z0-9]{2,}(?![A-Za-z0-9.-])/g;
const AADHAAR_REGEX = /(?<!\d)(?:\d{4}(?:[\s-]\d{4}){2}|\d{12})(?!\d)/g;
const INDIAN_MOBILE_REGEX =
  /(?<![\dA-Za-z.])(?:\+?91[\s-]?|0[\s-]?)?[6-9](?:[\s-]?\d){9}(?![\dA-Za-z:])/g;
const LANDLINE_REGEX = /(?<![\dA-Za-z.])0\d{2,4}(?:[\s-]?\d){6,8}(?![\dA-Za-z:])/g;

export function maskPII(text: string): string {
  let result = text.replace(URL_REGEX, (match) => {
    const trailingMatch = match.match(/[.,;!?]+$/);
    return trailingMatch ? `[URL]${trailingMatch[0]}` : "[URL]";
  });

  result = result.replace(EMAIL_REGEX, "[EMAIL]");
  result = result.replace(UPI_REGEX, "[UPI]");
  result = result.replace(AADHAAR_REGEX, "[AADHAAR]");
  result = result.replace(INDIAN_MOBILE_REGEX, "[PHONE]");

  result = result.replace(LANDLINE_REGEX, (match) => {
    const digitsOnly = match.replace(/\D/g, "");
    return digitsOnly.length >= 9 && digitsOnly.length <= 13 ? "[PHONE]" : match;
  });

  return result;
}
