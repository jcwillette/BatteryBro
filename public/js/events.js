// Choosing which of the team's events to show.

/** Local calendar date as "YYYY-MM-DD" (the format TBA uses for event dates). */
export function localDate(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Oldest first. */
export function sortEvents(events) {
  return [...events].sort(
    (a, b) => a.start_date.localeCompare(b.start_date) || a.key.localeCompare(b.key),
  );
}

/**
 * Pick the event to show automatically:
 *   1. an event running today (earliest start wins if there are two),
 *   2. otherwise the next event to start,
 *   3. otherwise the most recent past event.
 */
export function pickEvent(events, today) {
  const sorted = sortEvents(events);
  if (!sorted.length) return null;
  const running = sorted.find((e) => e.start_date <= today && today <= e.end_date);
  if (running) return running;
  const upcoming = sorted.find((e) => e.start_date > today);
  if (upcoming) return upcoming;
  return sorted[sorted.length - 1];
}
