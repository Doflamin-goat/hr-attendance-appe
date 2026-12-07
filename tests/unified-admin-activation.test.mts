import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const sql = readFileSync(new URL("../docs/081-unified-admin-membership-activation.sql", import.meta.url), "utf8");

test("manual activation grants only the verified APP Admin both office pairs", () => {
  assert.match(sql, /lower\(u\.email\) = 'app\.admin@attendance\.local'/);
  assert.match(sql, /p\.role = 'Admin' and p\.workspace = 'APP'/);
  assert.match(sql, /\(v_app_admin_id, 'APP', 'ITC'\)/);
  assert.match(sql, /\(v_app_admin_id, 'WAIS', 'MAIN'\)/);
  assert.match(sql, /on conflict \(user_id, workspace, hr_scope\) do nothing/);
  assert.doesNotMatch(sql, /wais\.admin@attendance\.local|update\s+public\.profiles|update\s+auth\.users/i);
});
