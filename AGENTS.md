# Repository Guidelines

## Project Structure & Module Organization

This pnpm workspace contains `apps/server` (Fastify/Socket.IO), `apps/web` (Vue/Pinia), `packages/protocol` (shared schemas), `packages/game-core` (pure rules), and `tests/e2e` (Playwright). Unit tests live beside each package under `test/` or as `*.test.ts`. Production audio belongs in `apps/web/public/audio`. Product and architecture decisions are documented in `product-requirements.md`, `technical-development.md`, and `task-breakdown.md`.

## Build, Test, and Development Commands

- `pnpm install`: install workspace dependencies.
- `pnpm dev`: run server and web clients.
- `pnpm check`: run formatting, linting, types, unit tests, and builds.
- `pnpm test:e2e`: build and run isolated Playwright clients.
- `pnpm --filter @lrs/server test`: run one package's tests.

Run `nvm use` first. Commit `pnpm-lock.yaml` whenever dependencies change.

## Coding Style & Naming Conventions

Use strict TypeScript, Prettier, ESLint, and two-space indentation. Use `camelCase` for values, `PascalCase` for types/components, and `UPPER_SNAKE_CASE` for constants. Name unit tests `*.test.ts` and Playwright files `*.spec.ts`.

Keep game rules pure and independent of Vue, Fastify, Socket.IO, filesystem access, and real timers. Import shared wire types from `packages/protocol`; do not duplicate them in applications.

## Testing Guidelines

Use Vitest for rules, state machines, projections, APIs, and components. Inject clocks and randomness for deterministic tests. Use separate Playwright browser contexts for the judge and each player. Cover normal, invalid, timeout, retry, and privacy paths. Run `pnpm check` before every commit; run `pnpm test:e2e` for user-flow changes.

## Commit & Pull Request Guidelines

After completing and verifying each change, commit the task-related files to local Git and report the commit hash.

Use Conventional Commits with an ASCII colon: `type(scope): summary`. Keep each commit focused and include a task ID when useful, for example `feat(game): CORE-003 implement wolf settlement`.

- `feat`: add a feature.
- `fix`: correct a bug.
- `docs`: change documentation only.
- `style`: change formatting without affecting behavior.
- `refactor`: restructure code without adding a feature or fixing a bug.
- `test`: add or update tests.
- `chore`: change build tooling, dependencies, or auxiliary tasks.

Pull requests require a concise summary, task IDs, verification commands, and UI screenshots when relevant. Explicitly call out protocol, security, audio, or deployment changes.

## Security & Configuration

Never commit passwords, session secrets, player tokens, identity assignments, or private action data. Keep secrets in environment variables, logs redacted, and all authorization checks on the server. Preserve the server-authoritative state machine and client-specific state projections.
