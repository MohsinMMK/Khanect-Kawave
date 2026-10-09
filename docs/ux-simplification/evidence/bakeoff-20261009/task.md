READ-ONLY TASK. Do not modify, create, stage or commit any file in this repository.

Repository: Khanect Kawave, a staff POS + accounting web app (React, TanStack Router, shadcn "base-luma" preset on Base UI). Read AGENTS.md and the relevant parts of DESIGN.md first.

Audit the first-run journey and the Settings experience for calm, step-by-step usability:
- frontend/src/routes/signup.tsx, setup.tsx, onboarding.tsx, invite.tsx and the components they use
- the Settings dialog/sections (find them under frontend/src)

Deliver a Markdown report (max 700 words) with:
1. Current journey: each screen, its fields/decisions, file:line refs.
2. The 8 highest-impact friction points, each with file:line evidence and a concrete fix that uses existing shadcn primitives in frontend/src/components/ui or DESIGN.md rules.
3. A proposed one-decision-per-screen onboarding sequence (max 6 steps) stating what is deferred to a post-setup checklist.
Only state facts you verified in source. No generic advice.
