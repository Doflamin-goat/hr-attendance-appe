import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const layout = readFileSync(new URL("../src/components/layout/RootLayout.tsx", import.meta.url), "utf8");
const styles = readFileSync(new URL("../src/index.css", import.meta.url), "utf8");

test("unread bell has a raised interactive surface, ringing icon, and brand-blue unread indicator", () => {
  assert.match(layout, /watts-notification-trigger[^\"]*rounded-full[^\"]*shadow-sm/);
  assert.match(layout, /watts-notification-bell-unread/);
  assert.match(layout, /bg-brand-600[\s\S]{0,260}watts-notification-badge-pulse/);
  assert.match(styles, /@keyframes watts-notification-bell-ring/);
  assert.match(styles, /@keyframes watts-notification-dot-pulse/);
});

test("notification inbox uses the compact reference layout and explicit read action", () => {
  assert.match(layout, /w-\[340px\]/);
  assert.match(layout, /Mark all read/);
  assert.match(layout, /markCurrentNotificationsSeen\(\); markAllMemoAlertsAsRead\(\)/);
  assert.match(layout, /max-h-\[min\(420px/);
  assert.doesNotMatch(layout, />Approval updates</);
  assert.doesNotMatch(layout, />Late reminders</);
});

test("notification motion respects reduced-motion preferences", () => {
  assert.match(styles, /prefers-reduced-motion: reduce/);
  assert.match(styles, /watts-notification-bell-unread,[\s\S]*?watts-notification-badge-pulse[\s\S]*?animation: none/);
});
