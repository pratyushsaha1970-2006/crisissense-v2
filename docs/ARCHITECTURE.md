# CrisisSense architecture

A short map of the code for reviewers. The README covers features and how to run it.

## Module map
| Folder | Responsibility |
|---|---|
| `api/` | Vercel serverless entry; exports the Express app |
| `server/src/app.ts` | Express app: security headers, rate limit, `/api/triage`, `/api/places`, `/api/health` |
| `server/src/agents/pipeline.ts` | Orchestrates the five agents for one request (about 50 lines) |
| `server/src/agents/pipeline/` | `prepare` (sanitise, mask, scan), `finalize` (Extractor guardrails), `stages` (one function per agent), `assemble` (results, cache, meta), `cache`, `types` |
| `server/src/agents/extractor*` | Extractor: batching, time budget, split-and-retry, half-open breaker trial |
| `server/src/agents/prioritizer.ts`, `priorityRules.ts` | Prioritizer and its deterministic guardrails (life-safety floor, ceilings, score bands) |
| `server/src/agents/deduper*` | Deduper: candidate pairs, merge vetoes, AI verdicts, union-find groups, outputs |
| `server/src/agents/planner*` | Planner: AI plans checked against the unit catalog, keyword rule table as backup |
| `server/src/agents/auditor.ts` | Auditor: deterministic checks plus optional AI review |
| `server/src/triage/llm*` | Gemini client: model chain, cooldowns, per-model thinking fallback, single attempt with timeout |
| `server/src/triage/fallback*` | Rule backup extractor: language, location, people, injuries, urgency, resources, evidence |
| `server/src/triage/` (rest) | Zod schemas, grounding check, location guard, circuit breaker, verification rules, prompt builder |
| `server/src/security/` | Sanitising, PII masking, injection and prank scanners, vulnerable groups |
| `server/src/knowledge/` | Purba Medinipur gazetteer and response-unit catalog (JSON + loaders) |
| `client/src/` | React UI: components, reducers (`state/`), i18n (en/hi/bn), demo data |
| `prompts/` | Versioned Markdown system prompts (`<agent>.v<N>.md`) |
| `scripts/eval/` | Labelled-set eval: dataset, metrics, paced AI runner, report writer |

## Request flow
1. `POST /api/triage` validates the body with Zod (max messages, max length).
2. `prepare`: every message is sanitised, PII-masked (phone, Aadhaar, email, UPI) and scanned for injection, prank and vulnerable groups. Ids become `m1..mN`.
3. Cache hits (same masked text, same prompt version) skip the agents.
4. Extractor (AI, batches of 4, max 3 in parallel) -> grounding check -> location guard -> scanners -> boat guardrail -> gazetteer lookup. Messages without an AI report use the rule backup.
5. Prioritizer -> Deduper -> Planner -> Auditor. Each one uses AI only while it is allowed, the circuit is closed and at least 12 s of the 55 s budget is left; otherwise it uses rules.
6. `assemble` builds one result per message (input order) with a decision trail (`agent@version`, source, model), caches AI results and returns batch meta.

## Agent contract
Every agent exports `name`, `version` and `run(items, { llm, useAi, timeoutMs, signal })`.

| Agent | Input | Output | Prompt | Guardrail (always deterministic) | Fallback |
|---|---|---|---|---|---|
| Extractor | masked text | report (Zod) | `extractor.v2` | grounding, vague-location guard, boat guardrail | rule backup |
| Prioritizer | report + vulnerable groups | urgency, score, target, reason | `prioritizer.v1` | `priorityRules.ts` | same rules |
| Deduper | reports + places | merge groups, related links | `deduper.v2` | merge vetoes (location evidence required) | rule merge |
| Planner | primary incidents | up to 3 unit suggestions | `planner.v1` | catalog units only, location notice | keyword rule table |
| Auditor | report + suggestions | issues, needs verification | `auditor.v1` | deterministic checks always run | checks only |

## Configuration
| Setting | Where | Default |
|---|---|---|
| `GEMINI_API_KEY` | env, server only | unset (rule backup only) |
| `GEMINI_MODELS` | env, comma-separated chain | unset |
| `GEMINI_THINKING` | env | `minimal` |
| `PIPELINE_AI_AGENTS` | env, `off` = AI for the Extractor only | on |
| Request budget | `agents/pipeline.ts` | 55 s |
| Batch size / concurrency / stagger | `agents/extractor.ts` | 4 / 3 / 1 s |
| Attempt timeout, cooldowns | `triage/llm/` | 20 s; 60 s after 429, 20 s after 503 or timeout |
| Cache | `agents/pipeline/cache.ts` | 200 entries, 15 min |

## Errors and degradation
Model chain (next model on failure) -> per-model cooldowns -> circuit breaker (opens after repeated failures; rate limits never trip it) -> rule backup for that message. The response always arrives, `meta.mode` says `ai`, `partial` or `backup`, and the UI shows it in the AI status badge.

## Design decisions
1. **Rules as a floor under AI.** The AI proposes; deterministic guardrails decide the final urgency, so a model error can never hide a life threat.
2. **No database.** The operator's queue lives in the browser; the server is stateless, which fits serverless hosting and keeps citizen data off disk.
3. **Coordinates only from the gazetteer.** The map never shows a place the model invented, and only after a human confirms it.
4. **Merge only with location evidence.** Two reports are never merged without the same gazetteer place, however similar the text is.
5. **Model names only from env.** Models change often; switching needs no code change and no redeploy of logic.

## Quality gates
`npm run check` = ESLint (size and complexity limits) + Prettier check + 3 TypeScript configs + Vitest + build. CI also runs a coverage gate, a secret scan, a repo-size check, the offline eval and `npm audit`.
