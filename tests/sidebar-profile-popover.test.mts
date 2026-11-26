import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const layout = readFileSync(new URL("../src/components/layout/RootLayout.tsx", import.meta.url), "utf8");

test("collapsed profile is an accessible button and has no standalone logout control", () => {
  const collapsedStart = layout.indexOf("{collapsed ? <div className=\"flex justify-center\">");
  const expandedStart = layout.indexOf(": <div className=\"flex items-center gap-3 rounded-lg", collapsedStart);
  const collapsedProfile = layout.slice(collapsedStart, expandedStart);
  assert.match(collapsedProfile, /ref=\{profileButtonRef\}/);
  assert.match(collapsedProfile, /aria-haspopup="menu"/);
  assert.match(collapsedProfile, /aria-expanded=\{profilePopoverOpen\}/);
  assert.match(collapsedProfile, /focus-visible:ring/);
  assert.doesNotMatch(collapsedProfile, /aria-label="Sign out"|title="Sign out"/);
});

test("popover shows the active workspace and role and calls the existing sign-out callback", () => {
  assert.match(layout, /workspace === "WAIS" \? "Main Office" : workspace === "APP" \? "ITC Plant" : "No workspace"/);
  assert.match(layout, /role \? `\$\{role\} access` : "Signed in"/);
  assert.match(layout, /setProfilePopoverOpen\(false\); onSignOut\(\);/);
  assert.match(layout, />\s*Logout\s*</);
});

test("outside click and Escape close the popover; Escape restores trigger focus", () => {
  assert.match(layout, /document\.addEventListener\("pointerdown", onPointerDown\)/);
  assert.match(layout, /event\.key === "Escape"/);
  assert.match(layout, /setProfilePopoverOpen\(false\);\s*profileButtonRef\.current\?\.focus\(\)/);
});

test("expanded account card remains visible with the existing sign-out action", () => {
  assert.match(layout, /: <div className="flex items-center gap-3 rounded-lg[\s\S]*?Main Office[\s\S]*?ITC Plant[\s\S]*?onClick=\{onSignOut\}[\s\S]*?aria-label="Sign out"/);
});
