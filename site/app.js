import { demoData, demoDone, demoExams, demoPlans, demoSyllabi } from "./demo.js";
import { linesFromText, parseSchedule, readSyllabus } from "./syllabus.js";

const $ = (id) => document.getElementById(id);
const DEMO = new URLSearchParams(location.search).has("demo");
// Demo checkmarks and tasks are kept apart from real ones.
const PREFIX = DEMO ? "planner-demo:" : "planner:";
const PASS_KEY = "planner:passphrase";
const VIEWS = ["day", "week", "month", "course", "priority", "syllabus"];
const PRIORITIES = ["high", "medium", "low"];
const PRIORITY_NAMES = { high: "High", medium: "Medium", low: "Low" };

const store = {
  read(key, fallback) {
    try {
      return JSON.parse(localStorage.getItem(PREFIX + key)) ?? fallback;
    } catch {
      return fallback;
    }
  },
  write(key, value) {
    try {
      localStorage.setItem(PREFIX + key, JSON.stringify(value));
    } catch {
      $("status").textContent = "This browser is blocking storage, so changes won't be saved.";
    }
  },
};

const state = {
  assignments: [],
  events: [],
  tasks: store.read("tasks", []),
  done: store.read("done", DEMO ? demoDone : {}),
  // What you add to an item: { [id]: { priority, minutes, started } }
  plans: store.read("plans", DEMO ? demoPlans : {}),
  // Lecture topics by course: { [course]: [{ date, label, topic }] }
  syllabi: store.read("syllabi", DEMO ? demoSyllabi : {}),
  exams: store.read("exams", DEMO ? demoExams : []),
  course: store.read("course", DEMO ? "ECE 2612" : ""),
  view: store.read("view", "week"),
  hideDone: store.read("hideDone", false),
  theme: store.read("theme", "dark"),
  cursor: startOfDay(new Date()),
  editing: null,
  editingExam: null,
};
if (!VIEWS.includes(state.view)) state.view = "week";

// ---------- Dates ----------

function startOfDay(d) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}
const pad = (n) => String(n).padStart(2, "0");
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const isDateOnly = (s) => s.length === 10;
// An item with no time is due at the end of its day.
const dueDate = (due) => new Date(isDateOnly(due) ? `${due}T23:59:59` : due);
const eventDate = (s) => new Date(isDateOnly(s) ? `${s}T00:00:00` : s);
const format = (d, options) => new Intl.DateTimeFormat(undefined, options).format(d);
const clock = (d) => format(d, { hour: "numeric", minute: "2-digit" });
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

// The day, week (from Monday), or month around a date. The end is not included.
function period(unit, date) {
  if (unit === "day") return [startOfDay(date), addDays(date, 1)];
  if (unit === "week") {
    const first = addDays(date, -((date.getDay() + 6) % 7));
    return [first, addDays(first, 7)];
  }
  return [new Date(date.getFullYear(), date.getMonth(), 1), new Date(date.getFullYear(), date.getMonth() + 1, 1)];
}

// ---------- Unlocking ----------

const fromBase64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function decrypt(file, passphrase) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(passphrase), "PBKDF2", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: fromBase64(file.salt), iterations: file.iterations },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"],
  );
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(file.iv) }, key, fromBase64(file.data));
  return JSON.parse(new TextDecoder().decode(plain));
}

function savedPassphrase() {
  try {
    return sessionStorage.getItem(PASS_KEY) ?? localStorage.getItem(PASS_KEY);
  } catch {
    return null;
  }
}
function savePassphrase(value, remember) {
  try {
    (remember ? localStorage : sessionStorage).setItem(PASS_KEY, value);
  } catch { /* The person will be asked again next time. */ }
}
function forgetPassphrase() {
  try {
    sessionStorage.removeItem(PASS_KEY);
    localStorage.removeItem(PASS_KEY);
  } catch { /* Nothing was saved. */ }
}

function open({ assignments, events = [] }, status) {
  state.assignments = assignments;
  state.events = events;
  $("status").textContent = status;
  $("lock").textContent = DEMO ? "Leave demo" : "Lock";
  $("gate").hidden = true;
  $("app").hidden = false;
  render();
}

function openPayload(payload) {
  const when = format(new Date(payload.syncedAt), { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  open(payload, `Updated ${when}`);
}

async function start() {
  if (DEMO) return open(demoData(), "Demo with made-up classes");

  let file = null;
  let problem = "";
  try {
    const response = await fetch("data.enc.json", { cache: "no-cache" });
    if (response.ok) file = await response.json();
    else if (response.status !== 404) problem = "Your assignments couldn't be loaded. Refresh to try again.";
  } catch {
    problem = "Your assignments couldn't be loaded. Check your connection, then refresh.";
  }

  if (!file) {
    $("unlock-fields").hidden = true;
    $("gate-text").textContent = problem || "Canvas isn't connected yet. Follow the setup steps in the README, then run the workflow.";
    $("gate").hidden = false;
    return;
  }

  const saved = savedPassphrase();
  if (saved) {
    try {
      return openPayload(await decrypt(file, saved));
    } catch {
      forgetPassphrase();
    }
  }
  $("gate").hidden = false;
  $("passphrase").focus();

  $("unlock").addEventListener("submit", async (event) => {
    event.preventDefault();
    const passphrase = $("passphrase").value.trim();
    $("gate-error").textContent = "";
    $("unlock-button").disabled = true;
    $("unlock-button").textContent = "Unlocking";
    try {
      const payload = await decrypt(file, passphrase);
      savePassphrase(passphrase, $("remember").checked);
      $("passphrase").value = "";
      openPayload(payload);
    } catch {
      $("gate-error").textContent = "That passphrase doesn't match. Check it and try again.";
      $("passphrase").select();
    } finally {
      $("unlock-button").disabled = false;
      $("unlock-button").textContent = "Unlock";
    }
  });
}

// ---------- Items ----------

const planOf = (item) => state.plans[item.id] ?? {};
const rank = (item) => {
  const i = PRIORITIES.indexOf(planOf(item).priority);
  return i < 0 ? PRIORITIES.length : i;
};
const time = (item) => (item.due ? dueDate(item.due).getTime() : Infinity);
// Unfinished first, then high priority, then whatever is due soonest.
const byPriority = (a, b) => isDone(a) - isDone(b) || rank(a) - rank(b) || (time(a) === time(b) ? 0 : time(a) - time(b));

const allItems = () => [...state.assignments, ...state.tasks].sort(byPriority);
const isDone = (item) => Boolean(state.done[item.id]);
const isLate = (item) => Boolean(item.due) && !isDone(item) && dueDate(item.due) < new Date();
const visible = (items) => (state.hideDone ? items.filter((i) => !isDone(i)) : items);
const within = (items, [from, to]) => items.filter((i) => i.due && dueDate(i.due) >= from && dueDate(i.due) < to);

function eventsOn(day) {
  const next = addDays(day, 1);
  return state.events
    .filter((e) => {
      const start = eventDate(e.start);
      const end = eventDate(e.end);
      return start < next && (end > day || (start >= day && +start === +end));
    })
    .sort((a, b) => eventDate(a.start) - eventDate(b.start));
}

const examDate = (exam) => new Date(`${exam.date}T${exam.time || "00:00"}:00`);
const examsOn = (day) => sortedExams().filter((e) => e.date === dayKey(day));
const sortedExams = () => [...state.exams].sort((a, b) => examDate(a) - examDate(b));
const lecturesOn = (day) =>
  Object.entries(state.syllabi).flatMap(([course, rows]) => rows.filter((l) => l.date === dayKey(day)).map((l) => ({ ...l, course })));

const allCourses = () =>
  [...new Set([...state.assignments, ...state.tasks, ...state.exams].map((i) => i.course).concat(Object.keys(state.syllabi)))]
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

function countdown(exam) {
  const days = Math.round((startOfDay(examDate(exam)) - startOfDay(new Date())) / 86_400_000);
  if (days < 0) return "Finished";
  return days === 0 ? "Today" : days === 1 ? "Tomorrow" : `In ${days} days`;
}

function duration(minutes) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h && `${h} hr`, m && `${m} min`].filter(Boolean).join(" ");
}

function setDone(items, value) {
  for (const { id } of items) {
    if (value) state.done[id] = true;
    else delete state.done[id];
  }
  store.write("done", state.done);
}

function setPlan(id, changes) {
  const plan = { ...state.plans[id], ...changes };
  for (const key of Object.keys(plan)) if (!plan[key]) delete plan[key];
  if (Object.keys(plan).length) state.plans[id] = plan;
  else delete state.plans[id];
  store.write("plans", state.plans);
}

// Opens Google Calendar with the event filled in. Nothing is saved until the
// person saves it there.
function googleLink(title, course, start, end) {
  const compact = (d) => d.toISOString().replace(/[-:]|\.\d{3}/g, "");
  const dates = end
    ? `${compact(start)}/${compact(end)}`
    : `${dayKey(start)}/${dayKey(addDays(start, 1))}`.replaceAll("-", "");
  const text = course ? `${title} (${course})` : title;
  return `https://calendar.google.com/calendar/render?${new URLSearchParams({ action: "TEMPLATE", text, dates })}`;
}

// The time estimate sets how long the block before the due time is.
function itemGoogleLink(item) {
  if (isDateOnly(item.due)) return googleLink(item.title, item.course, eventDate(item.due));
  const end = dueDate(item.due);
  return googleLink(item.title, item.course, new Date(end - (planOf(item).minutes ?? 30) * 60_000), end);
}

// ---------- Rendering ----------
// Text is always set as text, never as HTML, so a title can't inject code.

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c != null));
  return node;
}

function row(item, { showDate = false, showCourse = true } = {}) {
  const plan = planOf(item);
  const box = el("input", { type: "checkbox", checked: isDone(item), id: `box-${item.id}` });
  box.addEventListener("change", () => {
    setDone([item], box.checked);
    render(box.id);
  });

  const details = [];
  if (showCourse && item.course) details.push(el("span", { textContent: item.course }));
  if (item.due) {
    const d = dueDate(item.due);
    const at = isDateOnly(item.due) ? "" : clock(d);
    const date = showDate ? format(d, { weekday: "short", month: "short", day: "numeric" }) : "";
    if (date || at) details.push(el("span", { textContent: [date, at].filter(Boolean).join(", ") }));
  }
  if (plan.minutes) details.push(el("span", { textContent: `Takes ${duration(plan.minutes)}` }));
  if (isLate(item)) details.push(el("span", { className: "late", textContent: "Past due" }));

  const priority = el("select", { id: `priority-${item.id}`, className: `priority ${plan.priority ?? ""}` },
    el("option", { value: "", textContent: "Priority" }),
    ...PRIORITIES.map((p) => el("option", { value: p, textContent: PRIORITY_NAMES[p] })));
  priority.value = plan.priority ?? "";
  priority.setAttribute("aria-label", `Priority for ${item.title}`);
  priority.addEventListener("change", () => {
    setPlan(item.id, { priority: priority.value });
    render(priority.id);
  });

  let started = null;
  if (!isDone(item)) {
    started = el("button", {
      type: "button",
      id: `started-${item.id}`,
      className: plan.started ? "started on" : "started",
      textContent: plan.started ? "Started" : "Not started",
      title: plan.started ? "Change to not started" : "Change to started",
    });
    started.setAttribute("aria-label", `${item.title}: ${started.textContent}. ${started.title}`);
    started.addEventListener("click", () => {
      setPlan(item.id, { started: !plan.started });
      render(started.id);
    });
  }

  const edit = el("button", { type: "button", className: "link", id: `edit-${item.id}`, textContent: "Edit" });
  edit.setAttribute("aria-label", `Edit ${item.title}`);
  edit.addEventListener("click", () => openItem(item));

  return el("li", { className: isDone(item) ? "item done" : "item" },
    box,
    el("div", { className: "body" },
      el("label", { htmlFor: box.id, textContent: item.title }),
      details.length ? el("p", { className: "details" }, ...details) : null),
    el("div", { className: "controls" }, started, priority, edit));
}

function eventRow(event) {
  const when = isDateOnly(event.start) ? "All day" : `${clock(eventDate(event.start))} to ${clock(eventDate(event.end))}`;
  return el("li", { className: "event" }, el("span", { textContent: event.title }), el("span", { className: "when", textContent: when }));
}

function examRow(exam, { showCourse = true, showDate = false } = {}) {
  const edit = el("button", { type: "button", className: "link", id: `exam-${exam.id}`, textContent: "Edit" });
  edit.setAttribute("aria-label", `Edit ${exam.title}`);
  edit.addEventListener("click", () => openExam(exam));
  const when = [
    showDate && format(examDate(exam), { weekday: "short", month: "short", day: "numeric" }),
    exam.time && clock(examDate(exam)),
  ].filter(Boolean).join(", ");
  return el("li", { className: "event exam" },
    el("div", { className: "body" },
      el("strong", { textContent: exam.title }),
      el("p", { className: "details" },
        showCourse && exam.course ? el("span", { textContent: exam.course }) : null,
        when ? el("span", { textContent: when }) : null,
        exam.place ? el("span", { textContent: exam.place }) : null)),
    showDate ? el("span", { textContent: countdown(exam) }) : null,
    edit);
}

const lectureRow = (lecture) =>
  el("li", { className: "event lecture" }, el("span", { textContent: lecture.topic }), el("span", { className: "when", textContent: `${lecture.course} lecture` }));

const list = (items, options, before = []) => el("ul", {}, ...before, ...items.map((i) => row(i, options)));
const empty = (text) => el("p", { className: "empty", textContent: text });

function section(title, content, { today = false, side = null } = {}) {
  const heading = el("h3", { textContent: title });
  if (today) heading.append(el("span", { className: "sr", textContent: " (today)" }));
  return el("section", { className: today ? "row today" : "row" }, el("div", { className: "margin" }, heading, side), content);
}

function pageTitle(text) {
  const nav = el("div", { className: "nav" });
  const unit = state.view;
  if (["day", "week", "month"].includes(unit)) {
    const now = +period(unit, state.cursor)[0] === +period(unit, new Date())[0];
    const move = (id, label, change) => {
      const button = el("button", { type: "button", id, textContent: label, disabled: change === 0 && now });
      button.addEventListener("click", () => {
        const c = state.cursor;
        if (change === 0) state.cursor = startOfDay(new Date());
        else if (unit === "month") state.cursor = new Date(c.getFullYear(), c.getMonth() + change, 1);
        else state.cursor = addDays(c, change * (unit === "week" ? 7 : 1));
        render(id);
      });
      return button;
    };
    nav.append(move("previous", "Previous", -1), move("now", unit === "day" ? "Today" : `This ${unit}`, 0), move("next", "Next", 1));
  }
  return el("div", { className: "title" }, el("h2", { textContent: text }), nav);
}

// Unfinished work from before the day or week being shown.
function earlier(items, unit) {
  const [start] = period(unit, new Date());
  if (+period(unit, state.cursor)[0] !== +start) return [];
  const overdue = items.filter((i) => isLate(i) && dueDate(i.due) < start);
  if (!overdue.length) return [];
  const clear = el("button", { type: "button", className: "link", textContent: "Mark all done" });
  clear.addEventListener("click", () => {
    if (!confirm(`Mark ${overdue.length} earlier ${overdue.length === 1 ? "item" : "items"} as done?`)) return;
    setDone(overdue, true);
    render();
  });
  return [section("Earlier", list(overdue, { showDate: true }), { side: clear })];
}

function undated(items) {
  const shown = visible(items.filter((i) => !i.due));
  return shown.length ? [section("No date", list(shown))] : [];
}

function dayContent(items, day) {
  const due = within(items, period("day", day));
  const shown = visible(due);
  const before = [
    ...examsOn(day).map((e) => examRow(e)),
    ...lecturesOn(day).map(lectureRow),
    ...eventsOn(day).map(eventRow),
  ];
  if (shown.length || before.length) return list(shown, {}, before);
  return empty(due.length ? "Everything is done" : "Nothing due");
}

const views = {
  day() {
    const items = allItems();
    const today = dayKey(state.cursor) === dayKey(new Date());
    return [
      pageTitle(format(state.cursor, { weekday: "long", month: "long", day: "numeric" })),
      ...earlier(items, "day"),
      section(today ? "Today" : format(state.cursor, { weekday: "long" }), dayContent(items, state.cursor), { today }),
      ...undated(items),
    ];
  },

  week() {
    const items = allItems();
    const [first, end] = period("week", state.cursor);
    const last = addDays(end, -1);
    const sameMonth = first.getMonth() === last.getMonth();
    const out = [
      pageTitle(`${format(first, { month: "long", day: "numeric" })} to ${format(last, sameMonth ? { day: "numeric" } : { month: "long", day: "numeric" })}`),
      ...earlier(items, "week"),
    ];
    for (let n = 0; n < 7; n++) {
      const day = addDays(first, n);
      const due = within(items, period("day", day));
      out.push(section(format(day, { weekday: "long" }), dayContent(items, day), {
        today: dayKey(day) === dayKey(new Date()),
        side: el("div", {},
          el("p", { textContent: format(day, { month: "short", day: "numeric" }) }),
          due.length ? el("p", { textContent: `${due.filter(isDone).length} of ${due.length} done` }) : null),
      }));
    }
    return [...out, ...undated(items)];
  },

  month() {
    const items = allItems();
    const [first, end] = period("month", state.cursor);
    const grid = el("div", { className: "month" });
    const [monday] = period("week", first);
    for (let n = 0; n < 7; n++) {
      grid.append(el("p", { className: "weekday", textContent: format(addDays(monday, n), { weekday: "short" }) }));
    }
    for (let day = monday; day < end; ) {
      for (let n = 0; n < 7; n++, day = addDays(day, 1)) {
        const date = day;
        const due = within(items, period("day", date));
        const events = eventsOn(date);
        const exams = examsOn(date);
        const entries = [
          ...exams.map((e) => el("span", { className: "entry exam", textContent: e.title })),
          ...visible(due).map((i) => el("span", { className: `entry ${planOf(i).priority ?? ""} ${isDone(i) ? "done" : ""}`, textContent: i.title })),
          ...events.map((e) => el("span", { className: "entry calendar", textContent: e.title })),
        ];
        const more = entries.length - 3;
        const finished = due.filter(isDone).length;
        const cell = el("button", { type: "button", className: "cell" },
          el("span", { className: "number", textContent: date.getDate() }),
          ...entries.slice(0, 3),
          more > 0 ? el("span", { className: "more", textContent: `${more} more` }) : null,
          exams.length ? el("span", { className: "count exam", textContent: "Exam" }) : null,
          due.length ? el("span", { className: "count", textContent: `${finished}/${due.length}` }) : null);
        if (date < first || date >= end) cell.classList.add("outside");
        if (dayKey(date) === dayKey(new Date())) {
          cell.classList.add("today");
          cell.setAttribute("aria-current", "date");
        }
        cell.setAttribute("aria-label",
          `${format(date, { month: "long", day: "numeric" })}, ${exams.length ? "exam, " : ""}${due.length ? `${finished} of ${due.length} done` : "nothing due"}${events.length ? `, ${events.length} calendar ${events.length === 1 ? "event" : "events"}` : ""}`);
        cell.addEventListener("click", () => {
          state.cursor = date;
          setView("day");
        });
        grid.append(cell);
      }
    }
    return [pageTitle(format(first, { month: "long", year: "numeric" })), grid];
  },

  course() {
    const groups = new Map();
    for (const item of allItems()) {
      const name = item.course || "My tasks";
      groups.set(name, [...(groups.get(name) ?? []), item]);
    }
    const names = [...groups.keys()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    if (!names.length) return [pageTitle("Courses"), empty("No assignments yet. Add a task to get started.")];
    return [pageTitle("Courses"), ...names.map((name) => {
      const items = groups.get(name);
      const shown = visible(items);
      return section(name, shown.length ? list(shown, { showDate: true, showCourse: false }) : empty("Everything is done"),
        { side: el("p", { textContent: `${items.filter(isDone).length} of ${items.length} done` }) });
    })];
  },

  priority() {
    const items = visible(allItems());
    const groups = [...PRIORITIES, undefined].map((p) => [p, items.filter((i) => planOf(i).priority === p)]);
    return [pageTitle("By priority"), ...groups
      .filter(([p, group]) => p || group.length)
      .map(([p, group]) => section(p ? PRIORITY_NAMES[p] : "Not set",
        group.length ? list(group, { showDate: true }) : empty("Nothing here. Use an item's priority menu to add it.")))];
  },

  syllabus() {
    const courses = allCourses();
    if (!courses.includes(state.course)) state.course = courses[0] ?? "";
    const button = (id, label, action) => {
      const b = el("button", { type: "button", id, textContent: label });
      b.addEventListener("click", action);
      return b;
    };
    const heading = el("div", { className: "title" }, el("h2", { textContent: "Syllabus" }),
      el("div", { className: "nav" }, button("add-exam", "Add exam", () => openExam()), button("upload", "Upload syllabus", () => openSyllabus())));
    if (!courses.length) return [heading, empty("Upload a syllabus to see its lecture topics here, or add an exam date yourself.")];

    const picker = el("select", { id: "course-picker" }, ...courses.map((c) => el("option", { value: c, textContent: c })));
    picker.value = state.course;
    picker.addEventListener("change", () => {
      state.course = picker.value;
      store.write("course", state.course);
      render("course-picker");
    });

    const exams = sortedExams().filter((e) => e.course === state.course);
    const lectures = state.syllabi[state.course] ?? [];
    const today = dayKey(new Date());
    const next = lectures.find((l) => l.date && l.date >= today);
    const out = [
      heading,
      el("div", { className: "picker" }, el("label", { htmlFor: "course-picker", textContent: "Course" }), picker),
      section("Exams", exams.length
        ? el("ul", {}, ...exams.map((e) => examRow(e, { showCourse: false, showDate: true })))
        : empty("No exam dates for this course yet.")),
    ];
    if (!lectures.length) return [...out, section("Lectures", empty("No lecture topics yet. Upload this course's syllabus to add them."))];
    const table = el("ul", { className: "lectures" }, ...lectures.map((l) =>
      el("li", { className: l === next ? "next" : l.date && l.date < today ? "past" : "" },
        el("span", { className: "when", textContent: l.date ? format(eventDate(l.date), { weekday: "short", month: "short", day: "numeric" }) : l.label || "No date" }),
        el("span", { textContent: l.topic }),
        l === next ? el("strong", { textContent: l.date === today ? "Today" : "Up next" }) : null)));
    const change = button("edit-lectures", "Edit topics", () => openSyllabus(state.course));
    change.className = "link";
    return [...out, section("Lectures", table, { side: change })];
  },
};

function renderProgress() {
  const items = allItems();
  const cursor = ["day", "week", "month"].includes(state.view) ? state.cursor : new Date();
  const [first, end] = period("week", cursor);
  const short = { month: "short", day: "numeric" };
  const labels = {
    day: format(cursor, { weekday: "short", ...short }),
    week: `${format(first, short)} to ${format(addDays(end, -1), short)}`,
    month: format(cursor, { month: "long" }),
  };
  $("progress").replaceChildren(...["day", "week", "month"].map((unit) => {
    const due = within(items, period(unit, cursor));
    const done = due.filter(isDone).length;
    const name = { day: "Daily", week: "Weekly", month: "Monthly" }[unit];
    const bar = el("progress", { max: due.length || 1, value: done });
    bar.setAttribute("aria-label", `${name} progress`);
    const left = due.filter((i) => !isDone(i));
    const started = left.filter((i) => planOf(i).started).length;
    const minutes = left.reduce((sum, i) => sum + (planOf(i).minutes ?? 0), 0);
    const guessed = left.filter((i) => planOf(i).minutes).length;
    const note = !minutes ? null
      : guessed === left.length ? `About ${duration(minutes)} of work left`
      : `About ${duration(minutes)} left, plus ${left.length - guessed} with no estimate`;
    return el("div", { className: "meter" },
      el("p", { className: "meter-name" }, el("strong", { textContent: name }), el("span", { textContent: labels[unit] })),
      bar,
      el("p", { className: "meter-count", textContent: due.length ? `${done} of ${due.length} done${started ? `, ${started} started` : ""}` : "Nothing due" }),
      note ? el("p", { className: "note", textContent: note }) : null);
  }));

  const exams = sortedExams().filter((e) => e.date >= dayKey(new Date())).slice(0, 4);
  $("exams").replaceChildren(exams.length
    ? el("ul", {}, ...exams.map((e) => el("li", {},
      el("p", { className: "meter-name" }, el("strong", { textContent: e.title }), el("span", { textContent: countdown(e) })),
      el("p", { className: "note", textContent: [e.course, format(examDate(e), { month: "short", day: "numeric" })].filter(Boolean).join(", ") }))))
    : el("p", { className: "note", textContent: "Add exam dates in the Syllabus tab." }));

  const top = items.filter((i) => !isDone(i) && planOf(i).priority).slice(0, 5);
  $("top").replaceChildren(top.length
    ? el("ol", {}, ...top.map((i) => {
      const button = el("button", { type: "button", className: "link", textContent: i.title });
      button.addEventListener("click", () => openItem(i));
      return el("li", {}, button, el("p", {
        className: "note",
        textContent: [PRIORITY_NAMES[planOf(i).priority], i.due && `due ${format(dueDate(i.due), { weekday: "short", month: "short", day: "numeric" })}`].filter(Boolean).join(", "),
      }));
    }))
    : el("p", { className: "note", textContent: "Set a priority on an assignment and it shows up here." }));
}

function render(focusId) {
  for (const view of VIEWS) {
    if (view === state.view) $(`view-${view}`).setAttribute("aria-current", "page");
    else $(`view-${view}`).removeAttribute("aria-current");
  }
  $("hide-done").checked = state.hideDone;
  $("view").replaceChildren(...views[state.view]());
  renderProgress();
  if (focusId) document.getElementById(focusId)?.focus({ preventScroll: true });
}

function setView(view) {
  state.view = view;
  store.write("view", view);
  render(`view-${view}`);
}

// ---------- Adding and editing ----------

function fillCourses() {
  $("courses").replaceChildren(...allCourses().map((value) => el("option", { value })));
}

function openItem(item = null) {
  const own = !item || item.custom;
  const plan = item ? planOf(item) : {};
  state.editing = item;
  $("task-heading").textContent = !item ? "Add task" : own ? "Edit task" : item.title;
  $("own-fields").hidden = !own;
  $("task-title").required = own;
  $("task-title").value = item?.title ?? "";
  $("task-course").value = item?.course ?? "";
  $("task-date").value = item?.due?.slice(0, 10) ?? "";
  $("task-time").value = item?.due?.slice(11, 16) ?? "";
  $("task-time").setCustomValidity("");
  $("task-priority").value = plan.priority ?? "";
  $("task-hours").value = plan.minutes ? Math.floor(plan.minutes / 60) || "" : "";
  $("task-minutes").value = plan.minutes ? plan.minutes % 60 || "" : "";
  $("task-delete").hidden = !item?.custom;
  $("task-save").textContent = item ? "Save changes" : "Add task";

  $("canvas-link").hidden = !item?.url?.startsWith("https://");
  if (!$("canvas-link").hidden) $("canvas-link").href = item.url;
  $("google-link").hidden = !item?.due;
  if (item?.due) $("google-link").href = itemGoogleLink(item);

  fillCourses();
  $("task-dialog").showModal();
  $(own ? "task-title" : "task-priority").focus();
}

function closeItem() {
  const id = state.editing?.id;
  $("task-dialog").close();
  render(id ? `edit-${id}` : "add");
}

for (const id of ["task-date", "task-time"]) {
  $(id).addEventListener("input", () => $("task-time").setCustomValidity(""));
}

$("task-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const item = state.editing;
  let id = item?.id;
  if (!item || item.custom) {
    const title = $("task-title").value.trim();
    const date = $("task-date").value;
    const at = $("task-time").value;
    if (!title) return;
    if (at && !date) {
      $("task-time").setCustomValidity("Pick a due date to go with this time.");
      $("task-time").reportValidity();
      return;
    }
    id ??= `task-${crypto.randomUUID()}`;
    const task = { id, custom: true, title, course: $("task-course").value.trim(), due: date ? (at ? `${date}T${at}:00` : date) : null };
    state.tasks = [...state.tasks.filter((t) => t.id !== id), task];
    store.write("tasks", state.tasks);
  }
  setPlan(id, {
    priority: $("task-priority").value,
    minutes: Number($("task-hours").value) * 60 + Number($("task-minutes").value),
  });
  closeItem();
});

$("task-delete").addEventListener("click", () => {
  const item = state.editing;
  if (!confirm(`Delete "${item.title}"?`)) return;
  setDone([item], false);
  setPlan(item.id, { priority: "", minutes: 0, started: false });
  state.tasks = state.tasks.filter((t) => t.id !== item.id);
  store.write("tasks", state.tasks);
  closeItem();
});
$("task-cancel").addEventListener("click", closeItem);

// ---------- Exams ----------

function openExam(exam = null) {
  state.editingExam = exam;
  $("exam-heading").textContent = exam ? "Edit exam" : "Add exam";
  $("exam-title").value = exam?.title ?? "";
  $("exam-course").value = exam?.course ?? state.course;
  $("exam-date").value = exam?.date ?? "";
  $("exam-time").value = exam?.time ?? "";
  $("exam-place").value = exam?.place ?? "";
  $("exam-delete").hidden = !exam;
  $("exam-save").textContent = exam ? "Save changes" : "Add exam";
  $("exam-google").hidden = !exam;
  if (exam) {
    const start = examDate(exam);
    $("exam-google").href = googleLink(exam.title, exam.course, start, exam.time ? new Date(+start + 3_600_000) : null);
  }
  fillCourses();
  $("exam-dialog").showModal();
}

function closeExam() {
  const id = state.editingExam?.id;
  $("exam-dialog").close();
  render(id ? `exam-${id}` : "add-exam");
}

$("exam-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const title = $("exam-title").value.trim();
  const course = $("exam-course").value.trim();
  if (!title || !course) return;
  const id = state.editingExam?.id ?? crypto.randomUUID();
  const exam = { id, title, course, date: $("exam-date").value, time: $("exam-time").value, place: $("exam-place").value.trim() };
  state.exams = [...state.exams.filter((e) => e.id !== id), exam];
  store.write("exams", state.exams);
  state.course = course;
  store.write("course", course);
  closeExam();
});
$("exam-delete").addEventListener("click", () => {
  const exam = state.editingExam;
  if (!confirm(`Delete "${exam.title}"?`)) return;
  state.exams = state.exams.filter((e) => e.id !== exam.id);
  store.write("exams", state.exams);
  closeExam();
});
$("exam-cancel").addEventListener("click", closeExam);

// ---------- Syllabus ----------
// The reader's guesses are always shown for checking before they are saved.

function reviewRow(found = { kind: "lecture", date: "", time: "", label: "", topic: "" }) {
  const kind = el("select", {}, el("option", { value: "lecture", textContent: "Lecture" }), el("option", { value: "exam", textContent: "Exam" }));
  kind.value = found.kind;
  kind.setAttribute("aria-label", "Type");
  const date = el("input", { type: "date", value: found.date });
  date.setAttribute("aria-label", found.label ? `Date for ${found.label}` : "Date");
  const topic = el("input", { value: found.topic, maxLength: 200, placeholder: "Topic or exam name" });
  topic.setAttribute("aria-label", "Topic or exam name");
  const remove = el("button", { type: "button", className: "link", textContent: "Remove" });
  remove.setAttribute("aria-label", `Remove ${found.topic || "this row"}`);
  const line = el("li", { className: "review-row" }, kind, date, topic, remove);
  const check = () => { date.required = kind.value === "exam"; };
  kind.addEventListener("change", check);
  check();
  remove.addEventListener("click", () => line.remove());
  line.readRow = () => ({ kind: kind.value, date: date.value, time: found.time, label: date.value ? "" : found.label, topic: topic.value.trim() });
  if (found.label && !found.date) line.append(el("span", { className: "note", textContent: found.label }));
  return line;
}

function showReview(rows, message) {
  $("review-note").textContent = message;
  $("review-rows").replaceChildren(...rows.map(reviewRow));
  $("review").hidden = false;
  $("syllabus-save").hidden = false;
}

function openSyllabus(course = null) {
  $("syllabus-heading").textContent = course ? "Edit topics" : "Upload syllabus";
  $("syllabus-form").reset();
  $("syllabus-course").value = course ?? state.course;
  $("syllabus-course").readOnly = Boolean(course);
  $("syllabus-source").hidden = Boolean(course);
  $("syllabus-error").textContent = "";
  $("review").hidden = true;
  $("syllabus-save").hidden = true;
  fillCourses();
  if (course) showReview((state.syllabi[course] ?? []).map((l) => ({ ...l, kind: "lecture", time: "" })), "Change, add, or remove lectures.");
  $("syllabus-dialog").showModal();
}

async function scan(read) {
  $("syllabus-error").textContent = "Reading the syllabus";
  $("review").hidden = true;
  $("syllabus-save").hidden = true;
  let lines;
  try {
    lines = await read();
  } catch (error) {
    $("syllabus-error").textContent = {
      TOO_BIG: "That file is over 30 MB. Paste the schedule instead.",
      WRONG_TYPE: "Choose a PDF, Word (.docx), or text file. For anything else, paste the schedule instead.",
    }[error.message] ?? "That file couldn't be opened. Paste the schedule instead.";
    return;
  }
  const rows = parseSchedule(lines);
  if (!rows.length) {
    $("syllabus-error").textContent = lines.some((l) => l.cells.length)
      ? "No dated topics or exams were found. Paste just the schedule part, or add rows yourself."
      : "This file has no readable text, so it may be a scan. Paste the schedule instead.";
    showReview([undefined], "Add each lecture or exam.");
    return;
  }
  const exams = rows.filter((r) => r.kind === "exam").length;
  const lectures = rows.length - exams;
  $("syllabus-error").textContent = "";
  showReview(rows, `Found ${lectures} ${lectures === 1 ? "lecture" : "lectures"} and ${exams} ${exams === 1 ? "exam" : "exams"}. Check them against your syllabus before saving.`);
}

$("syllabus-file").addEventListener("change", () => {
  const file = $("syllabus-file").files[0];
  if (file) scan(() => readSyllabus(file));
});
$("syllabus-read").addEventListener("click", () => scan(async () => linesFromText($("syllabus-text").value)));
$("review-add").addEventListener("click", () => {
  const line = reviewRow();
  $("review-rows").append(line);
  line.querySelector("select").focus();
});
$("syllabus-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const course = $("syllabus-course").value.trim();
  if (!course || $("review").hidden) return;
  const rows = [...$("review-rows").children].map((line) => line.readRow()).filter((r) => r.topic);
  const lectures = rows.filter((r) => r.kind === "lecture").map(({ date, label, topic }) => ({ date, label, topic }));
  const editing = $("syllabus-source").hidden;
  if (!editing && lectures.length && state.syllabi[course]?.length && !confirm(`Replace the lecture topics already saved for ${course}?`)) return;
  if (lectures.length) {
    // Dated lectures in order. Week-only ones keep the syllabus's order.
    state.syllabi[course] = lectures.every((l) => l.date) ? lectures.sort((a, b) => a.date.localeCompare(b.date)) : lectures;
  } else if (editing) delete state.syllabi[course];
  store.write("syllabi", state.syllabi);

  // Uploading again doesn't duplicate an exam that is already there.
  for (const { date, time, topic } of rows.filter((r) => r.kind === "exam")) {
    if (state.exams.some((e) => e.course === course && e.date === date)) continue;
    state.exams.push({ id: crypto.randomUUID(), title: topic, course, date, time, place: "" });
  }
  store.write("exams", state.exams);
  state.course = course;
  store.write("course", course);
  $("syllabus-dialog").close();
  render("course-picker");
});
$("syllabus-cancel").addEventListener("click", () => $("syllabus-dialog").close());

// ---------- Controls ----------

function applyTheme() {
  document.documentElement.dataset.theme = state.theme;
  $("theme").textContent = state.theme === "dark" ? "Light pages" : "Dark pages";
}
$("theme").addEventListener("click", () => {
  state.theme = state.theme === "dark" ? "light" : "dark";
  store.write("theme", state.theme);
  applyTheme();
});

$("add").addEventListener("click", () => openItem());
for (const view of VIEWS) $(`view-${view}`).addEventListener("click", () => setView(view));
$("hide-done").addEventListener("change", (event) => {
  state.hideDone = event.target.checked;
  store.write("hideDone", state.hideDone);
  render();
});
$("lock").addEventListener("click", () => {
  if (!DEMO) forgetPassphrase();
  location.href = location.pathname;
});

// Two open tabs stay in step, so one can't overwrite the other's changes.
addEventListener("storage", (event) => {
  const key = ["done", "tasks", "plans", "exams", "syllabi"].find((k) => event.key === PREFIX + k);
  if (!key) return;
  state[key] = store.read(key, ["tasks", "exams"].includes(key) ? [] : {});
  if (!$("app").hidden) render();
});

applyTheme();
start();
