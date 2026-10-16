# HR Attendance System Agent Instructions

## Working branch and safety

- Work on checkpoint branches. Keep `main` stable.
- Do not switch to, merge into, commit to, or push `main` unless the user explicitly requests it.
- Do not push, deploy to Vercel, or apply Supabase SQL or migrations without explicit user approval.
- Never modify an already-applied migration. Use a forward-only migration when a database change is approved.
- Preserve APP/ITC and WAIS/MAIN workspace isolation, role permissions, authentication, RLS assumptions, and existing attendance behavior.
- Preserve unrelated working-tree changes. Inspect `git status` and `git diff` before editing.

## Risk-based workflow

Classify each task before delegating work:

- LIGHT: UI text, styling, labels, or a small reversible presentation fix. Use one efficient agent with focused verification.
- STANDARD: forms, CRUD, or moderate frontend/service changes. Use an implementation agent and an independent review.
- COMPLEX: cross-layer behavior, attendance calculations, or non-security database work. Use two independent investigations, two adversarial audits, a synthesis, delegated implementation, and an independent implementation review.
- CRITICAL: authentication, RLS, migrations, production data, authorization, or high-risk regressions. Use the full multi-agent workflow with rigorous validation.

Escalate the classification when tests fail, evidence conflicts, scope expands, or repository behavior is unclear. Never skip database, security, or regression checks to reduce usage.

## Delegated model preferences

Use only verified available delegated model identifiers:

- LIGHT: `gpt-6-luna`
- STANDARD: `gpt-6-sol`
- COMPLEX: `gpt-6.1-sol`
- CRITICAL: `gpt-6-astra`

The main model remains manually selected by the user. Do not claim that it switches automatically. Delegate only when the task risk or required independent review justifies it.

## Validation

- Run checks appropriate to the change, including TypeScript, focused regression tests, build, and `git diff --check` when applicable.
- Do not claim a test or build passed unless it actually executed successfully.
- Report environment blockers separately from assertion failures.
- Review the final diff and staged file list before any user-authorized commit or push.

## Reporting

Keep final reports concise and use this order where practical:

`Completed | Tests | Database | Git | Next Step`
