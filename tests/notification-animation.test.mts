import assert from "node:assert/strict";
import test from "node:test";
import { approvalNotificationSeenId, hasNewUnreadNotification, notificationBadgeLabel, notificationSeenKey, readSeenNotificationIds, saveSeenNotificationIds, unseenNotificationIds } from "../src/utils/notificationAnimation.ts";

test("first notification load does not trigger a new-unread animation", () => {
  assert.equal(hasNewUnreadNotification(null, new Set(["memo:1"])), false);
});

test("only a genuinely new unread ID triggers the bell", () => {
  const previous = new Set(["memo:1", "approval:2"]);
  assert.equal(hasNewUnreadNotification(previous, new Set(previous)), false);
  assert.equal(hasNewUnreadNotification(previous, new Set(["memo:1"])), false);
  assert.equal(hasNewUnreadNotification(previous, new Set(["memo:1", "approval:2", "memo:3"])), true);
});

test("notification badge uses a compact cap without changing the count", () => {
  assert.equal(notificationBadgeLabel(1), "1");
  assert.equal(notificationBadgeLabel(99), "99");
  assert.equal(notificationBadgeLabel(100), "99+");
});

test("opening marks 33 IDs seen without removing the notification history", () => {
  const ids = Array.from({ length: 33 }, (_, index) => `approval:${index}`);
  const seen = new Set<string>();
  assert.equal(unseenNotificationIds(ids, seen).length, 33);
  const afterOpen = new Set([...seen, ...ids]);
  assert.equal(unseenNotificationIds(ids, afterOpen).length, 0);
  assert.equal(ids.length, 33);
  assert.deepEqual(unseenNotificationIds([...ids, "approval:new"], afterOpen), ["approval:new"]);
  assert.equal(hasNewUnreadNotification(new Set(), new Set(["approval:new"])), true);
});

test("seen IDs persist across refresh and stay scoped to user, workspace and role", () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
  const appKey = notificationSeenKey("user-a", "APP", "HR");
  saveSeenNotificationIds(storage, appKey, new Set(["memo:1", "approval:2"]));
  assert.equal(unseenNotificationIds(["memo:1", "approval:2"], readSeenNotificationIds(storage, appKey)).length, 0);
  assert.equal(readSeenNotificationIds(storage, notificationSeenKey("user-a", "WAIS", "HR")).size, 0);
  assert.equal(readSeenNotificationIds(storage, notificationSeenKey("user-b", "APP", "HR")).size, 0);
  assert.equal(readSeenNotificationIds(storage, notificationSeenKey("user-a", "APP", "Admin")).size, 0);
});

test("a new approval status on the same record is a new notification", () => {
  const approved = approvalNotificationSeenId("exemption-1", "approved");
  const restored = approvalNotificationSeenId("exemption-1", "restored");
  assert.notEqual(approved, restored);
  assert.deepEqual(unseenNotificationIds([restored], new Set([approved])), [restored]);
});

test("seen-state pruning retains every currently visible notification", () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
  const current = Array.from({ length: 550 }, (_, index) => `approval:current-${index}`);
  saveSeenNotificationIds(storage, "scope", new Set([...current, ...Array.from({ length: 600 }, (_, index) => `old:${index}`)]), current);
  assert.equal(unseenNotificationIds(current, readSeenNotificationIds(storage, "scope")).length, 0);
  assert.equal(readSeenNotificationIds(storage, "scope").size, 1050);
});
