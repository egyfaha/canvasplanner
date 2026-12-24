import assert from "node:assert/strict";
import test from "node:test";
import { linesFromText, parseSchedule } from "../site/syllabus.js";

const parse = (text) => parseSchedule(linesFromText(text), new Date(2026, 11, 24));
const brief = (rows) => rows.map((r) => [r.kind, r.date || r.label, r.topic]);

test("reads a table, using the topic column", () => {
  assert.deepEqual(brief(parse(`ECE 2612 Spring 2027
Homework is worth 3/4 of 40% of the grade. You may 5 times resubmit.
Week\tDate\tReading\tTopic\tDue
1\tMon 1/11\tCh. 1\tNumber systems\tHW 1
1\tWed 1/13\tCh. 2\tBoolean algebra
5\tMon 2/8\tNone\tMidterm Exam 1
5\tWed 2/10\tCh. 5\tReview for exam 2
Last day to withdraw: March 22`)), [
    ["lecture", "2027-01-11", "Number systems"],
    ["lecture", "2027-01-13", "Boolean algebra"],
    ["exam", "2027-02-08", "Midterm Exam 1"],
    ["lecture", "2027-02-10", "Review for exam 2"],
  ]);
});

test("reads lists, ranges, week numbers, and exam sentences", () => {
  const rows = parse(`Jan 12 - Kinematics
January 19-21: Newton's laws
Week 3: Energy and work
Office hours are 2-3. The final exam is on Tuesday, May 4, 2027, 10:30 am - 12:30 pm`);
  assert.deepEqual(brief(rows), [
    ["lecture", "2027-01-12", "Kinematics"],
    ["lecture", "2027-01-19", "Newton's laws"],
    ["lecture", "Week 3", "Energy and work"],
    ["exam", "2027-05-04", "The final exam"],
  ]);
  assert.equal(rows[3].time, "10:30");
});
