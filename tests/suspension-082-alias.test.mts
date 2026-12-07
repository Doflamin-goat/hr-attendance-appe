import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const original = readFileSync(new URL("../supabase/migrations/080_suspension_management.sql", import.meta.url), "utf8");
const migration = readFileSync(new URL("../supabase/migrations/082_fix_suspension_effect_alias.sql", import.meta.url), "utf8");
const functionBody = (sql: string, name: string) => sql.match(new RegExp(`create (?:or replace )?function public\\.${name}\\([\\s\\S]*?end \\$\\$;`, "i"))?.[0] ?? "";

test("082 changes only the conflicting SQL aliases in the correction function", () => {
  const before = functionBody(original, "correct_suspension_dates");
  const after = functionBody(migration, "correct_suspension_dates");
  assert.ok(before && after);
  const loop = "for fx in select * from public.suspension_effects";
  const [validation, reconciliation] = after.split(loop);
  assert.equal((validation.match(/from public\.suspension_effects effect_row/g) ?? []).length, 5);
  assert.doesNotMatch(validation, /from public\.suspension_effects fx\b/);
  assert.match(reconciliation, /fx\.source_file_id/);
  assert.equal(
    after.replace("create or replace function", "create function")
      .replaceAll("from public.suspension_effects effect_row", "from public.suspension_effects fx")
      .replaceAll("effect_row.", "fx."),
    before,
  );
});

test("deletion still uses confirmed correction and restoration retains its own scoped RPC", () => {
  assert.match(functionBody(original, "delete_suspension"), /public\.correct_suspension_dates\(p_id,v_dates,p_reason,true,p_expected_impact\)/);
  assert.match(functionBody(original, "restore_suspension"), /public\.suspension_require_hr\(\)/);
  assert.match(functionBody(original, "restore_suspension"), /public\.suspension_restore_impact\(p_id\)/);
  assert.match(migration, /^begin;[\s\S]*create or replace function public\.correct_suspension_dates[\s\S]*commit;\s*$/m);
  assert.doesNotMatch(migration, /\b(?:drop|truncate|alter table|grant)\b/i);
});
