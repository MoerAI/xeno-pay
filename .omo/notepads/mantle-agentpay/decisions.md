# Decisions — mantle-agentpay

## [2026-06-12] Architecture Decisions
- Mock Issuer is primary (Korea not in Stripe Issuing availability; test cards can't hit external merchants)
- Stripe adapter is stub only, env-switchable, fail-fast without STRIPE_SECRET_KEY
- Backend: Hono + bun:sqlite (NOT NestJS/PG/Redis — hackathon timeline)
- Agent: scripted CLI (NOT LLM — deterministic demo required)
- Tests: TDD for contracts (Foundry), agent-executed QA for server/web
- No ORM — raw SQL via bun:sqlite
- No crypto escrow (Model 3 excluded)
- markFailed = terminal (consumes one-time mandate on issuer decline)
- Policy-reject does NOT consume mandate (Demo B: mandate stays Active after over-amount)
