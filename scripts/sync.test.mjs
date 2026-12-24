import assert from "node:assert/strict";
import test from "node:test";
import { encrypt, fetchFeed, parseAssignments, parseEvents } from "./sync.mjs";

const feed = [
  "BEGIN:VCALENDAR",
  "BEGIN:VEVENT",
  "UID:event-assignment-101",
  "DTSTART;VALUE=DATE;VALUE=DATE:20260914",
  "SUMMARY:Lab 2\\, part A: adders",
  "  and muxes [ECE-2612-001]",
  "URL;VALUE=URI:https://canvas.example.edu/calendar?include_contexts=course_55&mo",
  " nth=09&year=2026#assignment_101",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "UID:event-assignment-102",
  "DTSTART:20260912T035900Z",
  "SUMMARY:Essay",
  "URL:javascript:alert(1)",
  "BEGIN:VALARM",
  "SUMMARY:ignore me",
  "END:VALARM",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "UID:event-calendar-event-7",
  "DTSTART:20260913T150000Z",
  "SUMMARY:Lecture [ECE-2612-001]",
  "END:VEVENT",
  "END:VCALENDAR",
].join("\r\n");

test("keeps assignments only, sorted, with safe direct links", () => {
  assert.deepEqual(parseAssignments(feed), [
    { id: "event-assignment-102", title: "Essay", course: "Other", due: "2026-09-12T03:59:00Z", url: null },
    {
      id: "event-assignment-101",
      title: "Lab 2, part A: adders and muxes",
      course: "ECE-2612-001",
      due: "2026-09-14",
      url: "https://canvas.example.edu/courses/55/assignments/101",
    },
  ]);
});

test("rejects a login page", () => {
  assert.throws(() => parseAssignments("<!doctype html><title>Log in</title>"), /did not return a calendar/);
});

test("encrypted output holds no readable text", async () => {
  const out = JSON.stringify(await encrypt({ title: "Secret homework" }, "correct horse battery"));
  assert.ok(!out.includes("Secret homework"));
  assert.ok(!out.includes("correct horse"));
  assert.ok(!out.includes(Buffer.from("Secret homework").toString("base64").slice(0, 16)));
});

test("expands repeating Google events, with changes and cancellations", () => {
  const google = [
    "BEGIN:VCALENDAR",
    "BEGIN:VTIMEZONE", "TZID:America/New_York",
    "BEGIN:DAYLIGHT", "TZOFFSETFROM:-0500", "TZOFFSETTO:-0400", "DTSTART:19700308T020000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU", "END:DAYLIGHT",
    "BEGIN:STANDARD", "TZOFFSETFROM:-0400", "TZOFFSETTO:-0500", "DTSTART:19701101T020000", "RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU", "END:STANDARD",
    "END:VTIMEZONE",
    "BEGIN:VEVENT", "UID:a", "SUMMARY:Class", "DTSTART;TZID=America/New_York:20261026T100000", "DTEND;TZID=America/New_York:20261026T110000", "RRULE:FREQ=WEEKLY;COUNT=4", "EXDATE;TZID=America/New_York:20261109T100000", "END:VEVENT",
    "BEGIN:VEVENT", "UID:a", "SUMMARY:Class (moved)", "RECURRENCE-ID;TZID=America/New_York:20261116T100000", "DTSTART;TZID=America/New_York:20261117T120000", "DTEND;TZID=America/New_York:20261117T130000", "END:VEVENT",
    "BEGIN:VEVENT", "UID:b", "SUMMARY:Break", "DTSTART;VALUE=DATE:20261125", "DTEND;VALUE=DATE:20261128", "END:VEVENT",
    "BEGIN:VEVENT", "UID:c", "SUMMARY:Long ago", "DTSTART:20200101T100000Z", "DTEND:20200101T110000Z", "END:VEVENT",
    "BEGIN:VEVENT", "UID:d", "STATUS:CANCELLED", "SUMMARY:Off", "DTSTART:20261101T100000Z", "DTEND:20261101T110000Z", "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
  assert.deepEqual(parseEvents(google, new Date("2026-11-01T00:00:00Z")).map((e) => [e.title, e.start, e.end]), [
    ["Class", "2026-10-26T14:00:00.000Z", "2026-10-26T15:00:00.000Z"], // before clocks change
    ["Class", "2026-11-02T15:00:00.000Z", "2026-11-02T16:00:00.000Z"], // after
    ["Class (moved)", "2026-11-17T17:00:00.000Z", "2026-11-17T18:00:00.000Z"],
    ["Break", "2026-11-25", "2026-11-28"],
  ]);
});

test("retries server errors, and never puts the link in an error", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => new Response("BEGIN:VCALENDAR", { status: ++calls < 3 ? 500 : 200 }));
  const good = "https://canvas.example.edu/feeds/calendars/user_SECRET.ics";
  assert.equal(await fetchFeed(good, "CANVAS_ICS_URL", "Canvas", [0, 0]), "BEGIN:VCALENDAR");
  assert.equal(calls, 3);

  calls = -100;
  await assert.rejects(fetchFeed("https://canvas.example.edu/feeds/calendars/SECRET", "CANVAS_ICS_URL", "Canvas", [0]), (error) => {
    assert.match(error.message, /status 500.*complete Calendar Feed link/);
    assert.doesNotMatch(error.message, /SECRET|example/);
    return true;
  });
});
