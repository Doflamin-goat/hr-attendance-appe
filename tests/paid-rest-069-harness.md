# Migration 069 isolated PostgreSQL harness

`paid-rest-069-harness.ps1` creates a fresh PostgreSQL 16 container with no
host port and no external network. It uses fixed test-only credentials and
does not load project environment variables or any schema. Remove it with the
printed `docker rm -f` command when finished.

Start Docker Desktop manually, then run:

```powershell
& .\tests\paid-rest-069-harness.ps1
```

The SQL fixture and two-session concurrency runner still need to be built and
reviewed against a representative schema through migration 068. Migration 069
depends on at least the scoped auth helpers, Employee Master, upload/Late/
Undertime/Half-Day/Absence tables, exemptions and the migration 040 date-rule
trigger, Service tables and reconciliation, and audit tables. Do not substitute
an existing database or assume a hand-built partial schema proves compatibility.

Once that fixture is ready, run each scenario on a fresh database state and
assert rows after commit or rollback: successful upload; failure at punch,
Late, Undertime, and Half-Day stages; retry after failure; identical and changed
retry keys; two concurrent uploads; exemption before and during replacement in
both lock orders; on-time replacement; manual record preservation; APP/WAIS
authorization; selected and unselected Paid Rest employees; Service coverage;
revocation. Use two independent `docker exec -it <container> psql ...` sessions
for concurrency. Check upload requests, source punches, generated records,
exemption links, effect rows, and audit rows after each case.

No migration or fixture is loaded by the startup script. Passing source-text
tests or starting this container is not PostgreSQL integration verification.
