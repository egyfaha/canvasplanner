// Reads a syllabus (PDF, Word, or text) in the browser and finds the lecture
// schedule and exam dates. The file never leaves the computer.
//
// Every reader returns lines: [{ cells: [{ x, text }], close }]
// "close" means the line sits right under the one before it.

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = "(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)";
const NAMED = new RegExp(`\\b${MONTH}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?!\\d)(?:,?\\s+(20\\d\\d))?`, "i");
const NUMERIC = /(?<![\d/.])(\d{1,2})\/(\d{1,2})(?:\/(20\d\d|\d\d))?(?![\d/%])/;
const ISO = /\b(20\d\d)-(\d\d)-(\d\d)\b/;
const EXAM = /\b(mid-?terms?|exams?|finals?|tests?\s*#?\d)\b/i;
const NOT_EXAM = /\b(review|prep|practice|project|paper|essay|report|presentations?|draft|drop|withdraw|solutions?)\b/i;
// What may come before the date on a schedule row: weekday, week or lecture number.
const LEAD = /^(?:[\s|:.,()#–-]|week|wk|lecture|lec|class|day|\d{1,2}|(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?|[MTWRF]\b)*$/i;
const TIDY = /^(?:[\s|:.,;()#–-]|(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?\b|[MTWRF]\b(?=\s*(?:\t|$))|\d{1,2}(?=\s*\t))+/i;

const pad = (n) => String(n).padStart(2, "0");

function findDate(text) {
  let m = ISO.exec(text);
  if (m) return { index: m.index, end: m.index + m[0].length, year: +m[1], month: +m[2], day: +m[3] };
  const found = [];
  m = NAMED.exec(text);
  // "may" in the middle of a sentence is not a month.
  if (m && /[A-Z]/.test(m[1][0])) {
    found.push({ index: m.index, end: m.index + m[0].length, year: m[3] ? +m[3] : null, month: MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1, day: +m[2] });
  }
  m = NUMERIC.exec(text);
  if (m) {
    found.push({ index: m.index, end: m.index + m[0].length, year: m[3] ? +m[3] % 100 + 2000 : null, month: +m[1], day: +m[2] });
  }
  return found.filter((d) => d.month >= 1 && d.month <= 12 && d.day >= 1 && d.day <= 31).sort((a, b) => a.index - b.index)[0] ?? null;
}

function findTime(text) {
  const m = /\b(\d{1,2})(?::(\d\d))?\s*(?:(?:-|–|to)\s*\d{1,2}(?::\d\d)?\s*)?([ap])\.?m\b/i.exec(text);
  if (!m || +m[1] > 12 || +m[1] < 1) return "";
  return `${pad((+m[1] % 12) + (m[3].toLowerCase() === "p" ? 12 : 0))}:${m[2] ?? "00"}`;
}

// Without a year on the date: use the term ("Spring 2027") or the nearest year.
function yearFor(date, term, today) {
  if (date.year) return date.year;
  if (term) return term;
  const distance = (y) => Math.abs(new Date(y, date.month - 1, date.day) - today);
  const y = today.getFullYear();
  return [y - 1, y, y + 1].sort((a, b) => distance(a) - distance(b))[0];
}

const clean = (s) => s.replace(/\s+/g, " ").replace(/^[\s|:.,;–-]+|[\s|:,;–-]+$/g, "").slice(0, 200);

// Returns [{ kind: "lecture" | "exam", date, time, label, topic }]
export function parseSchedule(lines, today = new Date()) {
  const all = lines.map((l) => l.cells.map((c) => c.text).join(" ")).join("\n");
  const term = +(/\b(?:spring|summer|fall|autumn|winter)\s+(?:semester\s+|term\s+)?(20\d\d)\b/i.exec(all)?.[1] ?? 0) || null;
  const rows = [];
  let topicX = null; // where the schedule's topic column starts, from its header
  let last = null;

  for (const { cells, close } of lines) {
    const text = cells.map((c) => c.text).join("\t").trim();
    if (!text) continue;
    const date = findDate(text);

    if (!date) {
      const header = cells.length > 1 && cells.length < 9 && cells.find((c) => /^(lecture |class )?(topics?|subject|content|material)\b/i.test(c.text.trim()));
      if (header) {
        topicX = header.x;
        last = null;
        continue;
      }
      const week = /^(?:week|wk)\.?\s*#?(\d{1,2})\b(.*)$/is.exec(text);
      if (week && clean(week[2])) {
        const topic = clean(pickTopic(cells.slice(cells.length > 1 ? 1 : 0), topicX, text).text.replace(/^(?:week|wk)\.?\s*#?\d{1,2}/i, ""));
        last = { kind: "lecture", date: "", time: "", label: `Week ${+week[1]}`, topic, x: null };
        rows.push(last);
        continue;
      }
      // A topic that wraps onto the next line, or sits under its date.
      const same = last && close && cells.find((c) => last.x !== null && Math.abs(c.x - last.x) < 6);
      if (same && last.extra < 3) {
        last.topic = clean(`${last.topic} ${same.text}`);
        last.extra++;
      } else if (last && !last.topic) {
        last.topic = clean(text);
      } else last = null;
      continue;
    }

    const iso = `${yearFor(date, term, today)}-${pad(date.month)}-${pad(date.day)}`;
    const before = text.slice(0, date.index);
    // Drop the end of a range such as "9/14 - 9/18" or "Sep 14-18".
    let after = text.slice(date.end);
    const range = /^\s*(?:-|–|to|&)\s*/.exec(after);
    if (range) {
      const rest = after.slice(range[0].length);
      const until = findDate(rest);
      if (until?.index === 0) after = rest.slice(until.end);
      else after = rest.replace(/^\d{1,2}(?:st|nd|rd|th)?\b(?!:\d)/, "");
    }
    const exam = EXAM.test(text) && !NOT_EXAM.test(text);

    if (LEAD.test(before)) {
      // Match the text after the date back to its columns.
      const parts = after.split("\t");
      const tail = cells.slice(cells.length - parts.length).map((c, i) => ({ x: c.x, text: parts[i] }));
      tail[0].text = tail[0].text.replace(TIDY, "");
      const picked = pickTopic(tail, topicX, after.replace(TIDY, ""));
      let topic = clean(picked.text);
      if (exam && !EXAM.test(topic)) topic = clean(tail.find((c) => EXAM.test(c.text))?.text ?? topic);
      last = { kind: exam ? "exam" : "lecture", date: iso, time: exam ? findTime(after) : "", label: "", topic, x: picked.x, extra: 0 };
      rows.push(last);
    } else if (exam) {
      // Keep only the sentence that names the exam.
      const sentence = before.split(/[.;!?]\s+/).filter((t) => EXAM.test(t)).at(-1) ?? "";
      const name = clean(sentence.replace(/\t/g, " ").replace(/\b(?:is|on|held|scheduled|for|will|be|date|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b/gi, " "));
      rows.push({ kind: "exam", date: iso, time: findTime(text), label: "", topic: EXAM.test(name) ? name.slice(0, 80) : "Exam" });
      last = null;
    } else last = null;
  }

  const seen = new Set();
  return rows
    .filter((r) => r.topic)
    .filter((r) => {
      const key = r.kind === "exam" ? `exam ${r.date}` : `${r.date}${r.label}${r.topic}`;
      return !seen.has(key) && seen.add(key);
    })
    .map(({ kind, date, time, label, topic }) => ({ kind, date, time, label, topic }));
}

function pickTopic(cells, topicX, fallback) {
  const worded = cells.filter((c) => /[a-z]{2}/i.test(c.text));
  if (!worded.length) return { x: topicX, text: /[a-z]/i.test(fallback) ? fallback : "" };
  if (topicX === null) return worded[0];
  return worded.reduce((a, b) => (Math.abs(b.x - topicX) < Math.abs(a.x - topicX) ? b : a));
}

// ---------- File readers ----------

export function linesFromText(text) {
  return text.split(/\r?\n/).map((line) => ({
    cells: line.trim().split(/\t+|\s{2,}|\s*\|\s*/).filter(Boolean).map((t, i) => ({ x: i * 100, text: t })),
    close: false,
  }));
}

async function linesFromPdf(buffer) {
  const pdfjs = await import("./vendor/pdf.min.js");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("./vendor/pdf.worker.min.js", import.meta.url).href;
  const task = pdfjs.getDocument({ data: buffer });
  const pdf = await task.promise;
  const lines = [];
  for (let n = 1; n <= Math.min(pdf.numPages, 60); n++) {
    const { items } = await (await pdf.getPage(n)).getTextContent();
    const words = items
      .filter((i) => i.str?.trim())
      .map((i) => ({ text: i.str, x: i.transform[4], y: i.transform[5], end: i.transform[4] + i.width, size: i.height || 10 }))
      .sort((a, b) => b.y - a.y);
    const groups = [];
    for (const word of words) {
      const group = groups.at(-1);
      if (group && Math.abs(group.y - word.y) < word.size * 0.5) group.words.push(word);
      else groups.push({ y: word.y, size: word.size, words: [word] });
    }
    groups.forEach((group, i) => {
      const cells = [];
      let end = -Infinity;
      for (const word of group.words.sort((a, b) => a.x - b.x)) {
        const gap = word.x - end;
        if (gap > word.size * 0.9) cells.push({ x: word.x, text: word.text });
        else cells.at(-1).text += (gap > word.size * 0.12 ? " " : "") + word.text;
        end = word.end;
      }
      lines.push({ cells, close: i > 0 && groups[i - 1].y - group.y < group.size * 1.7 });
    });
  }
  await task.destroy();
  return lines;
}

// A .docx file is a zip. This pulls out the one file that holds the text.
async function linesFromDocx(buffer) {
  const view = new DataView(buffer);
  let end = buffer.byteLength - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("Not a zip file");
  let at = view.getUint32(end + 16, true);
  let xml = null;
  for (let n = view.getUint16(end + 10, true); n > 0; n--) {
    const nameLength = view.getUint16(at + 28, true);
    const name = new TextDecoder().decode(new Uint8Array(buffer, at + 46, nameLength));
    if (name === "word/document.xml") {
      const local = view.getUint32(at + 42, true);
      const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      const data = new Blob([new Uint8Array(buffer, start, view.getUint32(at + 20, true))]);
      xml = view.getUint16(at + 10, true) === 0
        ? await data.text()
        : await new Response(data.stream().pipeThrough(new DecompressionStream("deflate-raw"))).text();
      break;
    }
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  if (!xml) throw new Error("No document text");

  const body = new DOMParser().parseFromString(xml, "application/xml").getElementsByTagName("w:body")[0];
  const textOf = (node) => {
    let out = "";
    for (const child of node.childNodes) {
      if (child.nodeName === "w:t") out += child.textContent;
      else if (child.nodeName === "w:tab") out += "\t";
      else if (child.nodeName === "w:br") out += " ";
      else out += textOf(child) + (child.nodeName === "w:p" ? " " : "");
    }
    return out;
  };
  const lines = [];
  for (const block of body.children) {
    if (block.nodeName === "w:tbl") {
      for (const tableRow of block.getElementsByTagName("w:tr")) {
        const cells = [...tableRow.children].filter((c) => c.nodeName === "w:tc");
        lines.push({ cells: cells.map((c, i) => ({ x: i * 100, text: textOf(c).trim() })), close: false });
      }
    } else lines.push(...linesFromText(textOf(block)));
  }
  return lines;
}

export async function readSyllabus(file) {
  if (file.size > 30_000_000) throw new Error("TOO_BIG");
  const name = file.name.toLowerCase();
  if (name.endsWith(".pdf")) return linesFromPdf(await file.arrayBuffer());
  if (name.endsWith(".docx")) return linesFromDocx(await file.arrayBuffer());
  if (/\.(txt|md|csv)$/.test(name)) return linesFromText(await file.text());
  throw new Error("WRONG_TYPE");
}
