// Fetches the Canvas feed (assignments) and, if set, a Google Calendar feed
// (events), then writes both encrypted to site/data.enc.json.
//
// This runs in public logs. Never print a feed URL, the passphrase,
// feed contents, or a raw error (fetch errors can include the URL).
import { rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import ICAL from "ical.js";

const OUTPUT = new URL("../site/data.enc.json", import.meta.url);
const ITERATIONS = 600_000;
const MIN_PASSPHRASE = 14;
const PAD_BLOCK = 16_384;
const DAY = 86_400_000;
const DAYS_BACK = 62;
const DAYS_AHEAD = 200;

// An error whose message is known to be safe to print.
export class SafeError extends Error {}

const unescapeText = (s) =>
  s.replace(/\\([nN,;\\])/g, (_, c) => (c.toLowerCase() === "n" ? " " : c)).trim();

function parseProperty(line) {
  // The value starts at the first colon that is not inside quotes.
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') quoted = !quoted;
    else if (line[i] === ":" && !quoted) {
      return { name: line.slice(0, i).split(";")[0].toUpperCase(), value: line.slice(i + 1) };
    }
  }
  return null;
}

// Returns "2026-09-01" for all-day items, or a date-time ending in Z for UTC.
function parseDate(value) {
  const m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)(Z?))?$/.exec(value.trim());
  if (!m) return null;
  const day = `${m[1]}-${m[2]}-${m[3]}`;
  return m[4] ? `${day}T${m[4]}:${m[5]}:${m[6]}${m[7]}` : day;
}

// Turns Canvas's calendar link into a direct link to the assignment.
function assignmentLink(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  const course = /course_(\d+)/.exec(url.searchParams.get("include_contexts") ?? "");
  const assignment = /^#assignment_(\d+)$/.exec(url.hash);
  return course && assignment
    ? `${url.origin}/courses/${course[1]}/assignments/${assignment[1]}`
    : url.href;
}

function requireCalendar(ics, name) {
  if (!/^\uFEFF?BEGIN:VCALENDAR/.test(ics.trimStart())) {
    throw new SafeError(`The ${name} link did not return a calendar. Copy the link again and update the secret.`);
  }
}

export function parseAssignments(ics) {
  requireCalendar(ics, "Canvas");
  const lines = ics.replace(/\r\n?/g, "\n").replace(/\n[ \t]/g, "").split("\n");
  const found = new Map();
  let event = null;
  let nested = 0;

  for (const line of lines) {
    if (line === "BEGIN:VEVENT") {
      event = {};
      nested = 0;
    } else if (event && line.startsWith("BEGIN:")) nested++;
    else if (event && line.startsWith("END:") && line !== "END:VEVENT") nested--;
    else if (event && line === "END:VEVENT") {
      const uid = event.UID ?? "";
      const due = event.DTSTART && parseDate(event.DTSTART);
      // Canvas marks assignments (quizzes included) in the UID.
      if (due && /assignment/i.test(uid)) {
        const summary = unescapeText(event.SUMMARY ?? "Untitled assignment");
        const m = /^(.*\S)\s*\[([^[\]]+)\]$/.exec(summary);
        found.set(uid, {
          id: uid,
          title: m ? m[1] : summary,
          course: m ? m[2].trim() : "Other",
          due,
          url: event.URL ? assignmentLink(event.URL) : null,
        });
      }
      event = null;
    } else if (event && nested === 0) {
      const p = parseProperty(line);
      if (p && !(p.name in event)) event[p.name] = p.value;
    }
  }
  return [...found.values()].sort((a, b) => a.due.localeCompare(b.due));
}

// All-day: "2026-09-01". No time zone: local date-time. Otherwise UTC with a Z.
function timeText(time) {
  if (time.isDate || time.zone === ICAL.Timezone.localTimezone) return time.toString();
  return time.toJSDate().toISOString();
}

// Expands repeating events, so a weekly class appears every week.
export function parseEvents(ics, now = new Date()) {
  requireCalendar(ics, "Google Calendar");
  const from = now.getTime() - DAYS_BACK * DAY;
  const to = now.getTime() + DAYS_AHEAD * DAY;
  const calendar = new ICAL.Component(ICAL.parse(ics.trim().replace(/^\uFEFF/, "")));
  const cancelled = (c) => c.getFirstPropertyValue("status") === "CANCELLED";

  // Changed occurrences of a repeating event share its UID.
  const groups = new Map();
  for (const component of calendar.getAllSubcomponents("vevent")) {
    const uid = component.getFirstPropertyValue("uid");
    if (!groups.has(uid)) groups.set(uid, { main: null, changed: [] });
    const group = groups.get(uid);
    if (component.hasProperty("recurrence-id")) group.changed.push(component);
    else group.main = component;
  }

  const events = [];
  const add = (item, start, end) => {
    if (cancelled(item.component)) return;
    const startMs = start.toJSDate().getTime();
    const endMs = end.toJSDate().getTime();
    if (endMs < from || startMs > to) return;
    events.push({ title: item.summary?.trim() || "Busy", start: timeText(start), end: timeText(end) });
  };

  for (const { main, changed } of groups.values()) {
    if (!main) {
      for (const component of changed) {
        const event = new ICAL.Event(component);
        add(event, event.startDate, event.endDate);
      }
      continue;
    }
    if (cancelled(main)) continue;
    const event = new ICAL.Event(main, { exceptions: changed });
    if (!event.isRecurring()) {
      add(event, event.startDate, event.endDate);
      continue;
    }
    const iterator = event.iterator();
    for (let n = 0; n < 50_000; n++) {
      const next = iterator.next();
      if (!next || next.toJSDate().getTime() > to) break;
      const { item, startDate, endDate } = event.getOccurrenceDetails(next);
      add(item, startDate, endDate);
    }
  }
  return events.sort((a, b) => a.start.localeCompare(b.start)).map((e, i) => ({ id: `event-${i}`, ...e }));
}

export async function encrypt(payload, passphrase) {
  const { subtle } = crypto;
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const bytes = new TextEncoder();
  const base = await subtle.importKey("raw", bytes.encode(passphrase), "PBKDF2", false, ["deriveKey"]);
  const key = await subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: ITERATIONS },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"],
  );
  // Pad with spaces so the file size doesn't show how many assignments there are.
  const plain = bytes.encode(JSON.stringify(payload));
  const padded = new Uint8Array(Math.ceil(plain.length / PAD_BLOCK) * PAD_BLOCK).fill(32);
  padded.set(plain);
  const data = await subtle.encrypt({ name: "AES-GCM", iv }, key, padded);
  const b64 = (b) => Buffer.from(b).toString("base64");
  return { v: 1, iterations: ITERATIONS, salt: b64(salt), iv: b64(iv), data: b64(data) };
}

export async function fetchFeed(raw, secret, name, retryWaits = [5_000, 15_000, 30_000]) {
  let url;
  try {
    url = new URL(raw.trim().replace(/^webcal:/i, "https:"));
  } catch {
    throw new SafeError(`${secret} is not a valid link.`);
  }
  if (url.protocol !== "https:") throw new SafeError(`${secret} must start with https:// or webcal://.`);
  // Says what looks wrong with a link without printing any of it.
  const hint =
    name === "Canvas" && !/^\/feeds\/calendars\/user_\w+\.ics$/.test(url.pathname)
      ? ` ${secret} doesn't look like a complete Calendar Feed link. Copy the whole link again.`
      : "";
  const headers = { "User-Agent": "Mozilla/5.0 (compatible; student-planner/1.0)", Accept: "text/calendar, */*" };
  let response, text;
  for (let attempt = 0; attempt <= retryWaits.length; attempt++) {
    if (attempt > 0) await new Promise((done) => setTimeout(done, retryWaits[attempt - 1]));
    try {
      response = await fetch(url, { headers, signal: AbortSignal.timeout(60_000) });
      text = await response.text();
    } catch {
      response = null;
    }
    // Only a busy or broken server is worth asking again.
    if (response && response.status < 500 && response.status !== 429) break;
  }
  if (!response) throw new SafeError(`Could not reach ${name}. The next scheduled run will try again.${hint}`);
  if (response.status >= 500) {
    throw new SafeError(`${name} had a server error (status ${response.status}) on every try.${hint || " The link looks complete, so try again later or copy it again."}`);
  }
  if (!response.ok) throw new SafeError(`${name} answered with status ${response.status}. The link in ${secret} may have changed.${hint}`);
  return text;
}

async function main() {
  const feedUrl = process.env.CANVAS_ICS_URL ?? "";
  const googleUrl = process.env.GOOGLE_ICS_URL ?? "";
  // Trimmed because pasting into the secret box often adds a line break.
  const passphrase = (process.env.PLANNER_PASSPHRASE ?? "").trim();
  await rm(OUTPUT, { force: true });

  if (!feedUrl.trim() && !passphrase) {
    console.log("No secrets set yet. The site will deploy with demo mode only.");
    return;
  }
  if (!feedUrl.trim()) throw new SafeError("The CANVAS_ICS_URL secret is missing.");
  if (passphrase.length < MIN_PASSPHRASE) {
    throw new SafeError(`PLANNER_PASSPHRASE is missing or shorter than ${MIN_PASSPHRASE} characters.`);
  }
  const assignments = parseAssignments(await fetchFeed(feedUrl, "CANVAS_ICS_URL", "Canvas"));
  const events = googleUrl.trim() ? parseEvents(await fetchFeed(googleUrl, "GOOGLE_ICS_URL", "Google Calendar")) : [];
  const locked = await encrypt({ syncedAt: new Date().toISOString(), assignments, events }, passphrase);
  await writeFile(OUTPUT, JSON.stringify(locked));
  console.log("Planner data fetched and encrypted.");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof SafeError ? error.message : "Sync failed. Details are hidden to keep your data private.");
    process.exitCode = 1;
  });
}
