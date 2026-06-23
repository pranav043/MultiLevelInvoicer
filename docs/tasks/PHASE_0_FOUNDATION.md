# Phase 0 — Foundation

## Outcome

A fresh checkout can install dependencies, run the React and Express applications directly, execute checks/tests, and provide consistent server infrastructure for later modules. This phase creates no domain behavior.

## P0-T01 — Runtime and dependency decision record

**Depends on:** none

**Goal:** Remove dependency ambiguity before scaffolding.

**Work:**

- Inspect the available/evaluator Node and npm versions and choose a supported minimum.
- Select and document exact categories: React build tool, SQLite driver/migration approach, schema validator, password hasher, cookie/session utilities, test runner, API test library, linter, and formatter.
- Prefer boring, maintained JavaScript libraries and direct local installation.
- Verify native dependency compatibility; prefer a portable fallback where installation risk is disproportionate.
- Add an ADR or update `docs/ASSUMPTIONS_AND_DECISIONS.md` with choices and rejected alternatives.

**Acceptance:** Selected dependencies satisfy JavaScript-only, Express, React, SQLite, cookie-session, validation, and test requirements; Node minimum and install risks are documented.

**Verification:** Run small environment/version/package-resolution checks only; no application code is required.

**Do not:** Add Docker, Redis, TypeScript, an external IdP, or a framework that replaces Express.

## P0-T02 — Root repository layout, code workspaces, and direct-run scripts

**Depends on:** P0-T01

**Goal:** Create the fixed GitHub submission layout and runnable frontend/backend workspaces.

**Work:**

- Keep repository documentation, `raw-requirements.txt`, `AGENTS.md`, root README, root `.gitignore`, and optional orchestration `package.json` at repository root.
- Create all executable code below `code/`, with React in `code/frontend` and Express in `code/backend`.
- Create root package/workspace configuration if it improves direct commands, while keeping package-specific dependencies/configuration in the appropriate code subfolder.
- Scaffold the React JavaScript frontend and Express JavaScript backend only in those fixed locations.
- Add direct scripts for install, development, build, start, test, lint, and format/check.
- Add one repository-root `.gitignore` covering dependencies, builds, environment files, logs, coverage, editor files, temporary data, and SQLite database/WAL/SHM files anywhere below the repository.
- Put package-specific `.env.example` files in the relevant frontend/backend folder; never commit real `.env` files.
- Define the local SQLite data-directory convention beneath `code/backend` or an ignored root runtime-data directory.
- Add a minimal root README setup section.

**Acceptance:** The only executable project roots are `code/frontend` and `code/backend`; one documented root command starts development services; frontend production build succeeds; backend exposes a temporary health response; the root `.gitignore` excludes generated artifacts, secrets, and SQLite runtime files throughout the repository.

**Verification:** Install, build, and start/smoke-test commands selected in P0-T01.

## P0-T03 — Server foundation and module contract convention

**Depends on:** P0-T02

**Goal:** Establish extractable logical service boundaries.

**Work:**

- Create `code/backend/src/shared` infrastructure boundaries and `code/backend/src/modules` directories listed in `docs/DESIGN_AND_PLAN.md`.
- Define module registration/public-entry conventions.
- Ensure modules receive dependencies through factories/composition rather than importing global mutable state.
- Add one harmless example/health module to demonstrate route registration, then keep it minimal.
- Document the prohibition on cross-module repository imports and how application-service contracts are called.

**Acceptance:** Server composition can register modules; a module exposes only an intentional public contract; dependency direction is documented and testable.

**Tests:** Module registration smoke test and a boundary/static convention test if practical.

## P0-T04 — Test, lint, format, and CI-local checks

**Depends on:** P0-T02

**Goal:** Make quality checks executable before features arrive.

**Work:**

- Configure the chosen test runner for server unit/integration tests and client tests.
- Configure API testing without binding a real public port.
- Configure lint and format checks for JavaScript/React.
- Provide a root `check` command that runs lint, tests, and build (or clearly equivalent scripts).
- Use isolated temporary SQLite paths for future test suites.

**Acceptance:** A deliberately failing test/lint issue is detected during setup, then removed; final root check passes.

**Tests:** At least one server smoke test and one client smoke test.

## P0-T05 — Configuration, errors, validation, and correlation IDs

**Depends on:** P0-T03, P0-T04

**Goal:** Give every future endpoint safe shared request behavior.

**Work:**

- Implement validated environment configuration with safe development defaults and fail-fast production requirements.
- Implement correlation-ID creation/validation and response propagation.
- Implement stable application error classes and one sanitized JSON error envelope.
- Implement request schema-validation helpers.
- Configure JSON/body size bounds, explicit CORS origin, secure-header baseline, and safe unknown-route behavior.
- Add structured logger interface with secret/header/body redaction rules.

**Acceptance:** Invalid config fails clearly; invalid request data yields stable safe errors; unexpected errors do not expose stacks in production mode; every response includes a correlation ID.

**Tests:** Config validation, supplied/generated correlation IDs, validation error, unknown route, unexpected error sanitization, body limit, and CORS behavior.

**Do not:** Implement authentication or authorization here.

## Phase completion gate

- Root check passes from a clean install.
- Direct local start instructions work.
- Future modules have stable composition, validation, error, correlation, logging, and test primitives.
- No domain or access-control shortcuts have been introduced.
