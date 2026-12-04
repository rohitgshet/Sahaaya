import test from "node:test";
import assert from "node:assert/strict";

import { buildCsv, csvCell } from "../js/csv.js";
import {
  canTransitionIssue,
  computeIssueReviewState,
  ISSUE_REVIEW_STATE,
} from "../js/issueStatus.js";
import { composeIssueLetter } from "../js/letter.js";
import { computeFollowUpStatus, FOLLOWUP_STATUS } from "../js/status.js";
import { isFarFuture, localToday, nextHouseholdCode } from "../js/utils.js";

test("computeFollowUpStatus handles overdue, due_today, upcoming, and completed", () => {
  const today = "2026-12-04";
  assert.equal(computeFollowUpStatus({ status: "pending", due_date: "2026-12-03" }, today), FOLLOWUP_STATUS.OVERDUE);
  assert.equal(computeFollowUpStatus({ status: "pending", due_date: "2026-12-04" }, today), FOLLOWUP_STATUS.DUE_TODAY);
  assert.equal(computeFollowUpStatus({ status: "pending", due_date: "2026-12-05" }, today), FOLLOWUP_STATUS.UPCOMING);
  assert.equal(computeFollowUpStatus({ status: "completed", due_date: "2026-12-01" }, today), FOLLOWUP_STATUS.COMPLETED);
});

test("localToday uses local calendar date across midnight boundaries", () => {
  assert.equal(localToday(new Date(2026, 11, 4, 23, 59, 59)), "2026-12-04");
  assert.equal(localToday(new Date(2026, 11, 5, 0, 0, 1)), "2026-12-05");
});

test("computeIssueReviewState handles overdue, due_today, waiting, and closed", () => {
  const today = "2026-12-04";
  assert.equal(computeIssueReviewState({ status: "submitted", review_date: "2026-12-03" }, today), ISSUE_REVIEW_STATE.OVERDUE);
  assert.equal(computeIssueReviewState({ status: "acknowledged", review_date: "2026-12-04" }, today), ISSUE_REVIEW_STATE.DUE_TODAY);
  assert.equal(computeIssueReviewState({ status: "in_progress", review_date: "2026-12-10" }, today), ISSUE_REVIEW_STATE.WAITING);
  assert.equal(computeIssueReviewState({ status: "resolved", review_date: "2026-12-01" }, today), ISSUE_REVIEW_STATE.CLOSED);
  assert.equal(computeIssueReviewState({ status: "withdrawn", review_date: "2026-12-01" }, today), ISSUE_REVIEW_STATE.CLOSED);
});

test("canTransitionIssue enforces valid workflow transitions", () => {
  assert.equal(canTransitionIssue("draft", "submitted"), true);
  assert.equal(canTransitionIssue("draft", "resolved"), false);
  assert.equal(canTransitionIssue("submitted", "acknowledged"), true);
  assert.equal(canTransitionIssue("resolved", "in_progress"), true);
  assert.equal(canTransitionIssue("withdrawn", "submitted"), false);
});

test("csvCell and buildCsv protect against formula injection and quote special chars", () => {
  assert.equal(csvCell("=CMD()"), "'=CMD()");
  assert.equal(csvCell("+1+1"), "'+1+1");
  assert.equal(csvCell("-2+3"), "'-2+3");
  assert.equal(csvCell("@SUM(A1)"), "'@SUM(A1)");
  assert.equal(csvCell("\tfoo"), "'\tfoo");
  assert.equal(csvCell('hello, "world"\nnext'), '"hello, ""world""\nnext"');

  const csv = buildCsv(["Title", "Note"], [["=1+1", "ok, fine"]]);
  assert.equal(csv, 'Title,Note\r\n\'=1+1,"ok, fine"');
});

test("composeIssueLetter withholds patient name by default and includes when toggled", () => {
  const hidden = composeIssueLetter({
    referenceNo: "ISS-0009",
    householdCode: "HH-0003",
    village: "Kesarwadi",
    patientName: "Savitri Bai",
    includePatientName: false,
  });
  assert.equal(hidden.includes("Savitri Bai"), false);
  assert.equal(hidden.includes("HH-0003"), true);

  const shown = composeIssueLetter({
    referenceNo: "ISS-0009",
    householdCode: "HH-0003",
    village: "Kesarwadi",
    patientName: "Savitri Bai",
    includePatientName: true,
  });
  assert.equal(shown.includes("Savitri Bai"), true);
});

test("isFarFuture and nextHouseholdCode work cleanly", () => {
  assert.equal(isFarFuture("2026-12-12", 7, "2026-12-04"), true);
  assert.equal(nextHouseholdCode([{ household_code: "HH-0006" }], 2).code, "HH-0007");
});
