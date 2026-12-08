// Shared Planner wording rules.

/** No incident gets more than three suggestions. */
export const MAX_SUGGESTIONS_PER_INCIDENT = 3;
const MAX_RATIONALE_CHARS = 240;

/** Adds "location must be confirmed first" when the location is unknown (once), max 240 chars. */
export function appendLocationNotice(rationale: string, location: string | null): string {
  if (location !== null || rationale.toLowerCase().includes("location must be confirmed")) {
    return rationale.slice(0, MAX_RATIONALE_CHARS);
  }
  return `${rationale}; location must be confirmed first`.slice(0, MAX_RATIONALE_CHARS);
}
