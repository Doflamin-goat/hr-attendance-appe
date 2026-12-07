import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { LOGIN_ACCOUNTS, resolveLoginAccount } from "../src/utils/loginAccounts.ts";

test("login redesign retains existing authentication and adds theme-aware presentation", () => {
  const page = readFileSync(new URL("../src/pages/LoginPage.tsx", import.meta.url), "utf8");
  const styles = readFileSync(new URL("../src/pages/login-page.css", import.meta.url), "utf8");
  assert.match(page, /signIn\(email, password\)/);
  assert.match(page, /<Navigate to="\/" replace \/>/);
  assert.match(page, /REMEMBER_ACCOUNT_KEY/);
  assert.match(page, /LOGIN_ACCOUNTS\.map/);
  assert.match(page, /<ThemeToggle \/>/);
  assert.match(page, /type=\{showPassword \? "text" : "password"\}/);
  assert.match(page, /Empowering people\.<br\/><span className="text-blue-300">Simplifying work\./);
  assert.match(page, /lg:grid-cols-\[45fr_55fr\]/);
  assert.match(styles, /prefers-reduced-motion: reduce/);
  assert.match(styles, /login-float/);
});

test("single Admin option uses APP Admin while both HR options and remembered selections remain valid", () => {
  assert.deepEqual(LOGIN_ACCOUNTS.map(({ label }) => label), ["ADMIN", "APP HR", "WAIS HR"]);
  assert.equal(LOGIN_ACCOUNTS.find(({ label }) => label === "ADMIN")?.email, "app.admin@attendance.local");
  assert.equal(resolveLoginAccount("wais.admin@attendance.local"), "app.admin@attendance.local");
  assert.equal(resolveLoginAccount("wais@attendance.local"), "wais@attendance.local");
  assert.equal(resolveLoginAccount("unknown@attendance.local"), "app@attendance.local");
});
