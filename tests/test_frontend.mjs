import test from "node:test";
import assert from "node:assert/strict";

import { computeFollowUpStatus, FOLLOWUP_STATUS } from "../app/static/js/status.js";
import { isFarFuture, localToday, nextHouseholdCode } from "../app/static/js/utils.js";

test("computeFollowUpStatus handles overdue, due_today, upcoming, and completed", () => {
  const today = "2026-12-04";

  assert.equal(
    computeFollowUpStatus({ status: "pending", due_date: "2026-12-03" }, today),
    FOLLOWUP_STATUS.OVERDUE
  );
  assert.equal(
    computeFollowUpStatus({ status: "pending", due_date: "2026-12-04" }, today),
    FOLLOWUP_STATUS.DUE_TODAY
  );
  assert.equal(
    computeFollowUpStatus({ status: "pending", due_date: "2026-12-05" }, today),
    FOLLOWUP_STATUS.UPCOMING
  );
  assert.equal(
    computeFollowUpStatus({ status: "completed", due_date: "2026-12-01" }, today),
    FOLLOWUP_STATUS.COMPLETED
  );
});

test("localToday uses local calendar date across midnight boundaries", () => {
  const lateNight = new Date(2026, 11, 4, 23, 59, 59); // Dec 4 2026 23:59:59 local
  const earlyMorning = new Date(2026, 11, 5, 0, 0, 1); // Dec 5 2026 00:00:01 local

  assert.equal(localToday(lateNight), "2026-12-04");
  assert.equal(localToday(earlyMorning), "2026-12-05");
});

test("localToday matches local Date getters rather than UTC ISO slice", () => {
  // Construct a Date and assert it matches getFullYear/getMonth/getDate
  const sample = new Date(2026, 0, 1, 0, 30, 0); // Jan 1 2026 00:30 local
  assert.equal(localToday(sample), "2026-01-01");
});

test("isFarFuture flags dates beyond maxDays", () => {
  const today = "2026-12-04";
  assert.equal(isFarFuture("2026-12-11", 7, today), false);
  assert.equal(isFarFuture("2026-12-12", 7, today), true);
});

test("nextHouseholdCode increments cleanly without collisions", () => {
  const existing = [
    { household_code: "HH-0001" },
    { household_code: "HH-0006" },
  ];
  const res = nextHouseholdCode(existing, 2);
  assert.equal(res.code, "HH-0007");
  assert.equal(res.counter, 7);
});
