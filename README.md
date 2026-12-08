# CrisisSense: AI Emergency Triage Command Center

> **Decision-support prototype, not a real emergency service. In an emergency call 112.**

**Live demo:** https://crisissense-v2.vercel.app
**Repository:** https://github.com/pratyushsaha1970-2006/crisissense-v2

CrisisSense turns messy disaster messages (Hindi, Bengali, English, romanized and code-mixed text, typos, emoji, duplicates, pranks) into a ranked, explainable queue that a control-room operator can verify in seconds. Built for Purba Medinipur (Haldia, Nandigram, Contai, Digha and nearby blocks), where cyclones and river floods hit every year.

## Contents
1. [Chosen vertical](#chosen-vertical)
2. [Approach and logic](#approach-and-logic)
3. [How the solution works](#how-the-solution-works)
4. [Assumptions](#assumptions)
5. [Evaluation](#evaluation)
6. [Security](#security)
7. [Accessibility](#accessibility)
8. [Testing](#testing)
9. [Efficiency](#efficiency)
10. [Project structure](#project-structure)
11. [Run it locally](#run-it-locally)
12. [Brief requirements → where they are implemented](#brief-requirements--where-they-are-implemented)
13. [Tools used](#tools-used)

## Chosen vertical
**CrisisSense: AI Emergency Triage Command Center** (disaster response).
Persona: a district control-room operator on a cyclone night, receiving hundreds of short messages from WhatsApp, SMS and helplines in three languages and scripts. They must decide, quickly and safely, who needs help first, without trusting the AI blindly.

## Approach and logic
1. **The AI extracts, rules decide the floor.** Gemini reads each message and returns strict JSON (language, location, people, injuries, resources, urgency, confidence, reason, evidence). Deterministic rules then apply a life-safety floor (trapped, drowning, heavy bleeding, not breathing, missing at sea… can never be ranked low), a vulnerable-group bump (child, elderly, pregnant, medical dependency, disability), and a ceiling for pranks and injection attempts.
2. **Zero hallucination: unknown stays unknown.** Every location, people count and injury must be backed by an exact quote from the message. A grounding check removes anything that is not in the text, and the card says "Unknown". Map pins come only from a fixed gazetteer, and only after an operator confirms the place.
3. **Human in the loop.** Low confidence, missing location, rule-based results, pranks, injections and Auditor issues show **Needs human verification**. The operator can Confirm, Edit (including the map place) or Reject. Team suggestions are labelled **Suggested, not dispatched**; there is no dispatch button.
4. **Explainable.** Every card shows a one-line reason, evidence quotes, a priority score with a response target (15 min / 1 h / 4 h / 12 h) and a decision trail naming each agent, its version, and whether AI or rules produced it.
5. **Graceful degradation.** If Gemini is slow, rate-limited or down, the same pipeline runs on deterministic rules and the UI says so honestly ("Backup mode", "Partial: 4 of 6 by AI").

## How the solution works

A module-by-module map, the agent contract, configuration and design decisions are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

### Architecture
```mermaid
flowchart LR
  U[Operator browser<br/>React + Vite] -->|POST /api/triage| S[Express API on Vercel]
  S --> P[Sanitize + PII mask<br/>+ injection & prank scan]
  P --> E[Extractor]
  E --> G[Grounding check]
  G --> PR[Prioritizer]
  PR --> D[Deduper]
  D --> PL[Planner]
  PL --> A[Auditor]
  A -->|ranked results + trail| U
  E & PR & D & PL & A <-->|structured JSON| GM[(Gemini API<br/>model chain, rate limiter,<br/>circuit breaker, cache)]
  E & PR & D & PL & A -.->|AI unavailable| R[Deterministic rule fallback]
```

### The five agents
| Agent | Prompt | What it does | Deterministic guardrail / fallback |
|---|---|---|---|
| Extractor | `prompts/extractor.v2.md` | Fields + evidence for each message, batched | Zod schema, grounding check, vague-location guard, rule extractor (keywords, numbers in 3 scripts, gazetteer place match) |
| Prioritizer | `prompts/prioritizer.v1.md` | Urgency, priority score, response target | `rules.v1`: life-safety floor, vulnerable bump, relief-only ceiling, prank/injection ceiling |
| Deduper | `prompts/deduper.v2.md` | Merges repeat reports of one incident (also across Simulate Night waves) | Never merges without location evidence; needs same place, same incident type and compatible people count; otherwise "Possibly related" |
| Planner | `prompts/planner.v1.md` | Suggests up to 3 teams from a fixed unit catalog | Unknown units dropped; rescue boat only with a water rescue signal; never dispatches |
| Auditor | `prompts/auditor.v1.md` | Checks each result for contradictions | Deterministic checks (numbers in reason exist in text, resource vs hazard, critical prank) |

### Prompt structure
Each prompt is a versioned Markdown file in `prompts/` (`<agent>.v<N>.md`) with the same sections: role, input format (citizen text always inside `<message id>` tags and declared as data), numbered rules with the zero-hallucination rule first, output JSON schema, and short examples. The version is recorded in every result's decision trail, so a change of prompt is visible and testable. Older versions stay in the repo (for example `deduper.v1.md` next to `deduper.v2.md`).

### Request flow
1. The browser sends up to 50 messages to `POST /api/triage` (Zod-validated).
2. The server cleans the text (Unicode normalisation, invisible characters removed), masks phone numbers, emails, UPI IDs and Aadhaar-like numbers, and runs the injection and prank scanners.
3. Messages go to Gemini in small batches (staggered, with per-model 429/503 cooldowns and a model chain set only by `GEMINI_MODELS`). Failed batches are retried one message at a time, then fall back to rules.
4. Results pass through the agents above and return with `meta` (AI / partial / backup, models used, merges).
5. The queue is sorted Critical → Low by priority score; the dashboard strip, map and Trust panel update live.

### Features
- **Triage:** paste one or many messages, or use **voice input** (en-IN, hi-IN, bn-IN; never auto-submits).
- **Simulate Night:** replays 36 invented messages from a cyclone night in 6 waves, at 1x/5x/20x, with a live dashboard.
- **Trust panel:** accuracy and hallucination rate on a 40-message labelled set, for the AI pipeline and the rule backup, with an urgency confusion matrix.
- **Map:** only operator-verified gazetteer places, one pin per place, plus an accessible table.
- **Interface in English, हिन्दी and বাংলা.**

## Assumptions
- Messages arrive as text (or browser speech-to-text); integration with WhatsApp/SMS gateways is out of scope.
- The gazetteer covers 12 places in Purba Medinipur; places outside it are shown as written but never pinned.
- Free Gemini API tier: short per-minute limits and occasional 503 "high demand" errors are expected, so the rule backup is part of the design, not an afterthought.
- No database: the queue lives in the operator's browser tab; the server keeps only a 15-minute in-memory cache. A production version would need authentication, an audit store and an SLA-backed model endpoint.
- People count is a number only when the message states one; "family" or "we" stays unknown.
- Duplicates are merged only with location evidence; when unsure the system keeps reports separate, because a wrong merge can hide an emergency.
- The labelled test set (40) and the night replay (36) were written by the team and are invented; the numbers show behaviour, not field accuracy.

## Evaluation

AI coverage: AI handled 40 of 40 (`100.0%`) reports on `extractor.v2` (`0` rule fallbacks).

| Metric | AI pipeline (`gemini-3.5-flash-lite`, `extractor.v2`, 2026-12-07; 40 AI / 0 backup) | Rule backup (no AI, 2026-12-07) |
|---|---|---|
| Urgency accuracy (strict) | 72.5% | 65.0% |
| Urgency accuracy (lenient) | 87.5% | 77.5% |
| Critical recall | 100.0% | 100.0% |
| Critical precision | 88.9% | 92.9% |
| Location accuracy | 97.5% | 95.0% |
| Unknown-stays-unknown | 100.0% | 100.0% |
| People count accuracy | 97.5% | 95.0% |
| Language accuracy | 100.0% | 87.5% |
| Injection detection | 100.0% | 100.0% |
| Prank detection | 100.0% | 100.0% |
| Hallucination rate | 0.8% (1 / 127 facts removed) | n/a (0 facts checked) |
| AI coverage | 100.0% (40 / 40) | 0.0% (0 / 40) |

Per-language accuracy (`n = 40`):

| Language | n | AI Urgency (lenient) / Location | Backup Urgency (lenient) / Location |
|---|---|---|---|
| English | 21 | 85.7% / 95.2% | 76.2% / 95.2% |
| Hindi | 7 | 100.0% / 100.0% | 57.1% / 100.0% |
| Bengali | 9 | 88.9% / 100.0% | 100.0% / 88.9% |
| Code-mixed | 2 | 50.0% / 100.0% | 50.0% / 100.0% |
| Other | 1 | 100.0% / 100.0% | 100.0% / 100.0% |

AI run urgency confusion matrix (`n = 40`):

| Expected \ Predicted | Critical | High | Medium | Low |
|---|---|---|---|---|
| **Critical** | 16 | 0 | 0 | 0 |
| **High** | 2 | 4 | 1 | 1 |
| **Medium** | 0 | 0 | 5 | 1 |
| **Low** | 0 | 0 | 0 | 10 |

Hallucination rate counts facts that the deterministic grounding check removed before display, divided by total facts asserted by AI (1 of 127 here).

How to reproduce: `npm run eval -- --offline` / `npm run eval -- --ai`

## Security
Summary below; full threat model in [SECURITY.md](SECURITY.md).
- API key only on the server (env var), never in the client or repo; CI secret scan.
- Prompt-injection scanner + data-only prompt framing; XSS-safe rendering and a strict CSP.
- PII masking before the AI call and before display; no message text in logs.
- Rate limiting, request size limits, per-model cooldowns, circuit breaker.

## Accessibility
- axe-core checks on every tab in all three languages (`tests/a11y.test.tsx`), keyboard-order tests, skip link, visible focus, 44 px touch targets, live regions for status, reduced-motion support, mobile layout down to 360 px.
- Urgency is never shown by colour alone (text badges everywhere, including the map).
- Lighthouse Accessibility on the live site: Performance 99, Accessibility 97, Best Practices 96, SEO 82 (mobile, 7 Dec 2026)

## Testing
197 automated tests across 46 files (Vitest + Testing Library + supertest), run in CI on every push with a coverage gate (`npm run test:coverage`: about 91% of lines and 83% of branches covered; CI fails below 85% lines / 75% branches):
- unit tests for every agent, rule set, scanner and reducer;
- a **golden night** test that runs the full 36-message night through the pipeline with AI off and checks urgency, counts, merges and guardrails;
- API tests, accessibility tests, keyboard tests, i18n key-parity tests and a no-`dangerouslySetInnerHTML` test;
- `npm run eval -- --offline` (rule backup) and `npm run eval -- --ai` (live Gemini) on the labelled set.

## Efficiency
- Small batches, at most a few Gemini calls per request (extractor batches + one call each for the other agents, skipped when not needed), 15-minute cache, so a repeated replay costs no API calls.
- Per-model cooldowns spread load across the model chain; circuit breaker stops hammering a failing API.
- The map library loads only when the Map tab opens; main bundle 128.40 kB gzip (444.77 kB raw), lazy map chunks 2.15 kB gzip (`VerifiedMap`, 5.53 kB raw) + 43.23 kB gzip (`leaflet`, 148.47 kB raw).
- Serverless deployment on Vercel; no database.

## Project structure
```text
api/                        Vercel serverless entry point exporting Express app
client/src/components/      UI panels: Intake, Queue, IncidentCard, SimulateNight, Trust, VerifiedMap, VoiceInput
client/src/state/           Pure React reducers and selectors for the triage queue and simulation clock
client/src/i18n/            English, Hindi and Bengali UI dictionaries and LanguageProvider/useT hook
client/src/data/            Static demo night-shift dataset, gazetteer place list and generated trust report
server/src/agents/          Five agents and the pipeline orchestrator (each large agent has a sub-folder of small modules)
server/src/agents/pipeline/ Pipeline steps: prepare, finalize, stages, assemble, cache
server/src/triage/          Schemas, grounding check, circuit breaker; llm/ (Gemini client) and fallback/ (rule backup)
server/src/security/        Input sanitization, PII masking, injection/prank scanners and vulnerability rules
server/src/knowledge/       Purba Medinipur gazetteer and response-unit catalog
prompts/                    Versioned Markdown system prompts loaded by the agent pipeline
eval/                       40-item labelled benchmark set and saved offline/AI evaluation outputs
scripts/                    CLI scripts: Gemini ping, eval (modules in scripts/eval/) and trust report
docs/                       ARCHITECTURE.md
tests/                      Vitest suite covering server agents, API endpoints, client UI, map, keyboard and a11y
```

## Run it locally
Requirements: Node 24, a Gemini API key from Google AI Studio.
```bash
git clone https://github.com/pratyushsaha1970-2006/crisissense-v2.git
cd crisissense-v2
npm install
cp .env.example .env        # then put your key in GEMINI_API_KEY and set GEMINI_MODELS
npm run dev                 # http://localhost:5173
npm run check               # lint + typecheck + all tests + production build
npm run eval -- --offline   # rule-backup evaluation, no key needed
```

Environment variables:

| Variable | Purpose | Default |
|---|---|---|
| `GEMINI_API_KEY` | Server-only Gemini API key (`process.env`, never exposed to client) | Unset (rule backup only) |
| `GEMINI_MODELS` | Comma-separated Gemini model chain in priority order | Unset |
| `GEMINI_THINKING` | Thinking budget level (`minimal`, `low`, `medium`, `high`, `xhigh`) | `minimal` |
| `PIPELINE_AI_AGENTS` | Set `off` to run only Extractor via AI and keep downstream agents on rules | Enabled (unset) |
| `PORT` | HTTP port for the Express server (`server/src/index.ts`) | `8080` |
| `NODE_ENV` | Set `production` to serve built `dist/client` assets and skip `dotenv` loading | Unset (development) |
| `GEMINI_MODEL` *(legacy)* | Single-model fallback when `GEMINI_MODELS` is empty (also used by `scripts/gemini-ping.ts`) | Unset |
| `GEMINI_FALLBACK_MODEL` *(legacy)* | Secondary model appended after `GEMINI_MODEL` when `GEMINI_MODELS` is empty | Unset |
| `GEMINI_RPM` | Per-minute pacing hint used by `npm run eval -- --ai` (`max(5 s, 60 s / GEMINI_RPM)` between items); live server uses 60 s HTTP 429 cooldowns | Unset (`5 s` min) |

## Brief requirements → where they are implemented
| Requirement | Implementation | Test(s) |
|---|---|---|
| Schema-validated extraction | `server/src/triage/schema.ts`, `server/src/triage/geminiSchema.ts`, `server/src/agents/extractor.ts` | `tests/schema.test.ts`, `tests/extractor.test.ts` |
| Single and bulk input | `client/src/components/IntakePanel.tsx`, `server/src/app.ts` | `tests/triage.api.test.ts` |
| Priority queue with reasons | `server/src/agents/prioritizer.ts`, `server/src/agents/priorityRules.ts`, `client/src/components/QueuePanel.tsx` | `tests/prioritizer.test.ts`, `tests/priorityRules.test.ts`, `tests/QueuePanel.test.tsx` |
| Needs human verification + Confirm/Edit/Reject | `server/src/triage/verification.ts`, `client/src/components/IncidentCard.tsx`, `client/src/state/queueReducer.ts` | `tests/IncidentCard.test.tsx`, `tests/queueReducer.test.ts` |
| Multi-agent pipeline with versioned prompts | `server/src/agents/pipeline.ts`, `server/src/agents/registry.ts`, `prompts/*.md` | `tests/pipeline.test.ts`, `tests/promptBuilder.test.ts` |
| Dedupe with location evidence | `server/src/agents/deduper.ts`, `server/src/knowledge/gazetteer.ts` | `tests/deduper.test.ts`, `tests/gazetteer.test.ts` |
| Suggestions, not dispatch | `server/src/agents/planner.ts`, `server/src/knowledge/units.ts`, `client/src/components/IncidentCard.tsx` | `tests/planner.test.ts`, `tests/IncidentCard.test.tsx` |
| Graceful fallback | `server/src/triage/fallback.ts`, `server/src/triage/llm.ts`, `server/src/triage/circuitBreaker.ts` | `tests/fallback.test.ts`, `tests/llm.test.ts`, `tests/circuitBreaker.test.ts`, `tests/goldenNight.test.ts` |
| Simulate Night | `client/src/components/SimulateNightPanel.tsx`, `client/src/state/simReducer.ts`, `client/src/data/nightShift.ts` | `tests/SimulateNightPanel.test.tsx`, `tests/simReducer.test.ts`, `tests/nightShift.test.ts` |
| Trust panel | `client/src/components/TrustPanel.tsx`, `scripts/eval.ts`, `scripts/build-trust-report.ts` | `tests/TrustPanel.test.tsx`, `tests/eval.test.ts`, `tests/buildTrustReport.test.ts` |
| Hindi / Bengali UI | `client/src/i18n/i18n.tsx`, `client/src/i18n/strings.en.ts`, `client/src/i18n/strings.hi.ts`, `client/src/i18n/strings.bn.ts` | `tests/i18n.test.tsx`, `tests/LanguageSwitch.test.tsx`, `tests/noHardcodedStrings.test.ts` |
| Voice input | `client/src/components/VoiceInput.tsx` | `tests/VoiceInput.test.tsx` |
| Verified-only map | `client/src/components/VerifiedMap.tsx`, `server/src/app.ts` (`/api/places`) | `tests/VerifiedMap.test.tsx`, `tests/places.api.test.ts` |
| Zero hallucination | `server/src/triage/groundCheck.ts`, `server/src/agents/auditor.ts`, `server/src/agents/guardrails.ts` | `tests/groundCheck.test.ts`, `tests/auditor.test.ts`, `tests/offlineInvariants.test.ts` |
| No keys in client or repo | `server/src/index.ts`, `server/src/triage/llm.ts`, `.gitignore`, `.github/workflows/ci.yml` | `tests/llm.test.ts`, `tests/health.test.ts` |
| Prompt injection + XSS protection | `server/src/security/injectionScanner.ts`, `server/src/triage/promptBuilder.ts`, `vercel.json` | `tests/injectionScanner.test.ts`, `tests/injection.test.ts`, `tests/noDangerousHtml.test.ts` |
| PII masking | `server/src/security/pii.ts`, `server/src/security/sanitize.ts` | `tests/pii.test.ts`, `tests/sanitize.test.ts` |
| Automated tests | `tests/`, `.github/workflows/ci.yml` | `npm test` (196 tests across 46 files) |
| Accessible mobile UI | `client/src/App.tsx`, `client/src/index.css` | `tests/a11y.test.tsx`, `tests/keyboard.test.tsx`, `tests/AppTabs.test.tsx` |
| Visible disclaimer | `client/src/App.tsx` | `tests/AppTabs.test.tsx`, `tests/LanguageSwitch.test.tsx` |

## Tools used
- **Google Antigravity**: the whole project was built, prompted and run inside it.
- **Gemini API** (`@google/genai`, structured JSON output) for the five agents.
- React 19, Vite, Tailwind CSS, Express 5, Zod, Vitest, Testing Library, supertest, axe-core, Leaflet + OpenStreetMap, Web Speech API, helmet, express-rate-limit.
- Vercel for hosting, GitHub Actions for CI.
