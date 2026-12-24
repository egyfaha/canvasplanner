// Made-up classes, dated around today so the demo always looks current.
// Columns: days from today, time, title, course, priority, minutes, done
const rows = [
  [-9, "23:59", "Reading response 5", "ENG 0802", "low", 30, false],
  [-3, "23:59", "Prelab 8", "ECE 2612", "medium", 45, true],
  [-2, "23:59", "Problem set 7: RC circuits", "ECE 2332", "high", 120, true],
  [-1, null, "Quiz 6: Karnaugh maps", "ECE 2612", "high", 60, true],
  [0, "17:00", "Peer review for draft 2", "ENG 0802", "low", 40, true],
  [0, "23:59", "Lab 8: traffic light state machine", "ECE 2612", "high", 150, false],
  [0, "23:59", "WebAssign 8: torque", "PHYS 2021", "medium", 60, false],
  [1, "10:00", "Midterm review sheet", "PHYS 2021", "medium", 90, false],
  [2, "23:59", "WebAssign 9: rotational motion", "PHYS 2021", "medium", 75, false],
  [3, "23:59", "Problem set 8: op-amps", "ECE 2332", "high", 120, false],
  [5, null, "Discussion post: sources", "ENG 0802", null, null, false],
  [7, "23:59", "Lab 9: UART transmitter", "ECE 2612", null, null, false],
  [8, "23:59", "Formula sheet", "PHYS 2021", "high", 45, false],
  [10, "23:59", "Essay 2 final", "ENG 0802", "medium", 180, false],
  [14, "23:59", "Project proposal", "ECE 2332", null, null, false],
];
const events = [
  [-2, "18:00", "19:00", "Robotics club"],
  [0, "12:30", "13:30", "Lunch with Maya"],
  [1, "15:00", "17:00", "Study group"],
  [5, "18:00", "19:00", "Robotics club"],
  [9, null, null, "Career fair"],
];

const id = (i) => `demo-${i}`;
function day(offset) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
}

export const demoData = () => ({
  assignments: rows.map(([offset, time, title, course], i) => ({
    id: id(i), title, course, due: time ? `${day(offset)}T${time}:00` : day(offset), url: null,
  })),
  events: events.map(([offset, from, to, title], i) => ({
    id: `event-${i}`,
    title,
    start: from ? `${day(offset)}T${from}:00` : day(offset),
    end: to ? `${day(offset)}T${to}:00` : day(offset + 1),
  })),
});
export const demoDone = Object.fromEntries(rows.flatMap((r, i) => (r[6] ? [[id(i), true]] : [])));
export const demoPlans = Object.fromEntries(
  rows.flatMap((r, i) => (r[4] ? [[id(i), { priority: r[4], minutes: r[5], started: [5, 9].includes(i) }]] : [])),
);

export const demoExams = [
  { id: "demo-exam-1", title: "Midterm 2", course: "PHYS 2021", date: day(8), time: "14:00", place: "Room 201" },
  { id: "demo-exam-2", title: "Exam 2: sequential logic", course: "ECE 2612", date: day(12), time: "10:00", place: "" },
];
export const demoSyllabi = {
  "ECE 2612": [
    [-9, "Karnaugh maps"], [-7, "Multiplexers and decoders"], [-2, "Latches and flip-flops"], [0, "Finite state machines"],
    [5, "Counters and shift registers"], [7, "Serial communication and UART"], [12, "Memory"],
  ].map(([offset, topic]) => ({ date: day(offset), label: "", topic })),
};
