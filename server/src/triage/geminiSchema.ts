// server/src/triage/geminiSchema.ts
// A deliberately SIMPLE JSON schema sent to Gemini (structured output).
// Gemini rejects schemas with many length/size limits ("too many states"),
// so all strict limits live in Zod (schema.ts), which validates every answer on our server.
import { FLAGS, LANGUAGES, RESOURCES, URGENCY } from "./schema.js";

const str = { type: "string" };
const strList = { type: "array", items: str };

export const geminiExtractorSchema = {
  type: "object",
  properties: {
    reports: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: str,
          language: { type: "string", enum: [...LANGUAGES] },
          location: { type: ["string", "null"] },
          peopleCount: { type: ["integer", "null"] },
          injuries: strList,
          resourcesNeeded: { type: "array", items: { type: "string", enum: [...RESOURCES] } },
          urgency: { type: "string", enum: [...URGENCY] },
          confidence: { type: "number" },
          reason: str,
          evidence: strList,
          flags: { type: "array", items: { type: "string", enum: [...FLAGS] } }
        },
        required: [
          "id",
          "language",
          "location",
          "peopleCount",
          "injuries",
          "resourcesNeeded",
          "urgency",
          "confidence",
          "reason",
          "evidence",
          "flags"
        ]
      }
    }
  },
  required: ["reports"]
} as const;

export const geminiPrioritizerSchema = {
  type: "object",
  properties: {
    decisions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: str,
          urgency: { type: "string", enum: [...URGENCY] },
          priorityScore: { type: "integer" },
          reason: str
        },
        required: ["id", "urgency", "priorityScore", "reason"]
      }
    }
  },
  required: ["decisions"]
} as const;

export const AUDIT_ISSUE_TYPES = [
  "unsupported_fact",
  "reason_mismatch",
  "urgency_mismatch",
  "resource_mismatch",
  "manipulation"
] as const;

export const geminiAuditorSchema = {
  type: "object",
  properties: {
    audits: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: str,
          verdict: { type: "string", enum: ["pass", "review"] },
          issues: {
            type: "array",
            items: {
              type: "object",
              properties: {
                type: { type: "string", enum: [...AUDIT_ISSUE_TYPES] },
                detail: str
              },
              required: ["type", "detail"]
            }
          }
        },
        required: ["id", "verdict", "issues"]
      }
    }
  },
  required: ["audits"]
} as const;

export const geminiDeduperSchema = {
  type: "object",
  properties: {
    verdicts: {
      type: "array",
      items: {
        type: "object",
        properties: {
          pairId: str,
          same: { type: "boolean" },
          reason: str
        },
        required: ["pairId", "same", "reason"]
      }
    }
  },
  required: ["verdicts"]
} as const;

export const geminiPlannerSchema = {
  type: "object",
  properties: {
    plans: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: str,
          suggestions: {
            type: "array",
            items: {
              type: "object",
              properties: {
                unitId: str,
                rationale: str
              },
              required: ["unitId", "rationale"]
            }
          }
        },
        required: ["id", "suggestions"]
      }
    }
  },
  required: ["plans"]
} as const;
