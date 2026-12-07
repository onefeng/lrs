# Repository Guidelines

## Project Structure & Module Organization

Planning documents:

- `product-requirements.md`: authoritative product rules and MVP acceptance criteria.
- `technical-development.md`: architecture, protocol, testing, and deployment design.
- `task-breakdown.md`: task IDs, dependencies, milestones, and requirement traceability.

Use the planned pnpm layout: `apps/server` for Fastify/Socket.IO, `apps/web` for Vue, `packages/protocol` for shared schemas, `packages/game-core` for pure rules, and `tests/e2e` for Playwright. Store audio in `apps/web/public/audio`.

## Build, Test, and Development Commands

No package scripts exist yet. Provide these root commands when implementation begins:

- `pnpm install`: install workspace dependencies.
- `pnpm dev`: run server and web clients.
- `pnpm build`: build the workspace.
- `pnpm test`: run Vitest.
- `pnpm test:e2e`: run Playwright scenarios.
- `pnpm lint`, `pnpm typecheck`, `pnpm format:check`: run quality checks.

Commit `pnpm-lock.yaml`; pass all checks.

## Coding Style & Naming Conventions

Use TypeScript strict mode, Prettier, ESLint, and two-space indentation. Use `camelCase` for variables/functions, `PascalCase` for types/components, and `UPPER_SNAKE_CASE` for constants. Name tests `*.test.ts` and reference task IDs such as `CORE-003`.

Keep game rules pure and independent of Vue, Fastify, Socket.IO, filesystem access, and real timers. Import shared wire types from `packages/protocol`; do not duplicate them in applications.

## Testing Guidelines

Use Vitest for rules, state machines, projections, APIs, and components. Inject clocks and randomness for deterministic tests. Use Playwright for one judge plus six/seven isolated players. Cover normal, invalid, timeout, and retry paths. Prove private data never reaches unauthorized clients.

## Commit & Pull Request Guidelines

Use Conventional Commits with an ASCII colon in the form `type(scope): summary`. The scope is optional; keep the summary short, imperative, and focused on one logical change. Include the task ID when available, for example `feat(game): CORE-003 implement wolf vote settlement`.

- `feat`: add a feature.
- `fix`: correct a bug.
- `docs`: change documentation only.
- `style`: change formatting without affecting behavior.
- `refactor`: restructure code without adding a feature or fixing a bug.
- `test`: add or update tests.
- `chore`: change build tooling, dependencies, or auxiliary tasks.

Pull requests should include a concise summary, task IDs, verification commands, and screenshots for UI changes. Call out protocol, security, audio, or deployment changes explicitly and update the corresponding documentation.

## Security & Configuration

Never commit passwords, session secrets, player tokens, identity assignments, or private action data. Keep secrets in environment variables, logs redacted, and all authorization checks on the server. Preserve the server-authoritative state machine and client-specific state projections.
