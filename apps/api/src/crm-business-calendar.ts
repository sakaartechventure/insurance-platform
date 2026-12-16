import type { CrmAutomation } from "@insurance/contracts";

type Calendar = CrmAutomation["calendars"][number];
const minute = 60_000;
const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function workingMinutes(calendar: Calendar) {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: calendar.timeZone,
    weekday: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const days = new Set(calendar.days);
  const holidays = new Set(calendar.holidays);
  return (value: number) => {
    const fields = Object.fromEntries(
      formatter.formatToParts(value).map(({ type, value }) => [type, value]),
    );
    const localMinute = Number(fields.hour) * 60 + Number(fields.minute);
    return (
      days.has(weekday.indexOf(fields.weekday ?? "")) &&
      !holidays.has(`${fields.year}-${fields.month}-${fields.day}`) &&
      localMinute >= calendar.startMinute &&
      localMinute < calendar.endMinute
    );
  };
}

// Count real working time through the local calendar, including skipped and repeated hours.
export function addBusinessMinutes(
  calendar: Calendar,
  start: Date,
  minutes: number,
) {
  const working = workingMinutes(calendar);
  const direction = Math.sign(minutes);
  let cursor = start.getTime();
  let remaining = Math.abs(minutes) * minute;
  while (remaining > 0) {
    const position = cursor % minute;
    const step = direction > 0 ? minute - position : position || minute;
    if (working(direction > 0 ? cursor : cursor - 1)) {
      if (remaining <= step) return new Date(cursor + direction * remaining);
      remaining -= step;
    }
    cursor += direction * step;
  }
  return new Date(cursor);
}

export function remainingBusinessMinutes(
  calendar: Calendar,
  from: Date,
  to: Date,
) {
  const working = workingMinutes(calendar);
  let milliseconds = 0;
  for (let cursor = from.getTime(); cursor < to.getTime();) {
    const end = Math.min(to.getTime(), cursor + minute - (cursor % minute));
    if (working(cursor)) milliseconds += end - cursor;
    cursor = end;
  }
  return milliseconds / minute;
}
