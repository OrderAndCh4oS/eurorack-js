# Coding standards

## Scope and performance boundary

This codebase has two zones with different rules:

- **Control plane & boundaries** (`server/`, `web/`, `src/js/app/`, `src/js/patches/`, `src/js/ui/`, `src/js/rack/`): apply all standards below. Validation, error handling, transactions, and clear structure happen here, off the audio thread.
- **Audio hot path** (`src/js/audio/worklet/`, `src/js/audio/graph.js`, and `process()` inside `src/js/modules/*/index.js`): **performance and zero-allocation discipline take precedence**. Do not introduce result wrappers, per-block validation, `try/catch`, logging, or helper indirection into `process()`. Validate inputs once at control-plane boundaries; enforce DSP invariants offline via `tests/rack/module-contracts.test.js` and `npm run audit:dsp` (see `docs/architecture.md` and `AGENTS.md`).

## Shape of the code

- Write each operation as a recipe: validate and authorize → load what it needs → decide → commit related changes atomically → respond.
- Use guard clauses for bad input and missing prerequisites; keep the happy path flat.
- Keep transport, domain decisions, and storage separate enough that each can be found and read on its own.
- Extract a helper only when it names a meaningful operation; don't scatter one action across many tiny files.
- Prefer explicit state shapes over flag bags and tuples that allow impossible states (frozen enums, discriminated `{ status, ... }` objects, and strict boundary schemas rather than loose boolean combinations).
- Parse untrusted input into validated values at the boundary, once (HTTP requests, patch v3 payloads, URL params, plugin manifests).
- Keep public interfaces small. Abstract only for real substitution or a real contract, not by habit.
- Clean up every browser resource you attach: DOM listeners, `ResizeObserver`/`MutationObserver`, `requestAnimationFrame`, and timers must register deterministic teardown.
- Comments explain why: invariants, non-obvious decisions, external contracts. Never restate what the code says.

## Errors

- Catch each error where it happens, handle it there, and log why it failed.
- Log the operation that failed and an actionable cause: the dependency's status or code, a timeout or I/O kind, the missing setting, or the field that failed to parse.
- No catch-alls that map every failure to one category, and no swallowed errors.
- Narrow exception for browser environment limits (e.g., `localStorage`/`sessionStorage` in restricted contexts, unavailable Web MIDI): isolate the fallback in a small, named boundary helper with a documented reason rather than burying a bare `catch {}` in domain code.
- Never turn a failure into an empty value or a fake success. Absence and failure are different things.
- Ordinary failures (requests, providers, storage, configuration) never crash the process.
- Show the user a safe next step that fits the page they're on; keep their draft, and keep unrelated features working.
- Keep secrets, tokens, cookies, personal data, request and response bodies, and URLs with query values out of logs.

## Data and side effects

- Commit related server writes in one transaction; check permissions in the same transaction as the write they guard.
- Make retries safe: mutating actions carry an idempotency key or revision/command ID so a repeat never applies the work twice.
- Apply irreversible or shared side effects (cloud patch saves, preview uploads, forks/likes, account actions, AudioWorklet topology swaps) cleanly and once; never report success when persistence is unknown.
- Bound everything: queues, pools, caches, page sizes, request bodies, payloads, timeouts, retries.
- Paginate with a stable order, and index the filters you actually use.
- Keep server-side and cross-request pending work durable (database), not in process memory or timers. (Client-side rack state, undo history, and live performance gestures are intentionally in-memory or browser-stored.)

## Security

- Validate and authorize at every boundary; scope every query to what the caller may see.
- Never weaken a safeguard (verification, CSRF, origin checks, rate limits, permissions, built-in-only cloud patch rules) to make a test or journey pass.
- Rate-limit per real client, not per shared connection or proxy address.

## Tests and verification

- Test through the real entry points people use: real database writes, real HTTP handlers, real browser journeys, visible failure states.
- Cover the failure paths too: refusals, outages, timeouts, lost replies, retries.
- Test against faithful stand-ins for external services, never the live service.
- Assert observable behavior — never echo inputs/params back at themselves or write tautologies (e.g. `>= 0` checks that pass on empty/silent output).
- Don't duplicate invariants already enforced globally by contract suites (`tests/rack/module-contracts.test.js`, `npm run audit:dsp`).
- Prove each fix with a test that fails without it.
- Base every claim on evidence: what was run, what was observed. Label anything assumed as unproven.
- Run the full check on the final change before calling it done.

## Scope and delivery

- Do what was asked; record other findings separately instead of widening the change.
- Fix root causes in the place that's wrong; no workarounds that hide a defect.
- Delete what a change makes obsolete, including scratch files.
- Commit coherent units with messages that say what changed and why.

## User-facing text

- Use the users' own words, not system terms; readable dates and correct plurals.
- Say what happened and what to do next.
- Preserve keyboard navigation, ARIA labels, and focus restoration across interactive controls, drawers, and dialogs.
