/**
 * Parses BVB's "DD.MM.YYYY HH:mm" timestamps as Europe/Bucharest local time.
 *
 * Not just a fixed +2/+3 offset — Romania observes EU summer time, so the
 * correct UTC offset for a given date depends on whether it falls inside the
 * DST window. This asks the ICU timezone database (via `Intl`) what the
 * offset actually was around that date, rather than hardcoding a rule that
 * would silently drift wrong every March/October.
 */
export function parseBvbDate(value: string): Date | null {
  // Day/month/hour/minute aren't reliably zero-padded — confirmed on the
  // live page 2026-09-02, where morning timestamps render as "9:39", not
  // "09:39". A fixed \d{2} silently dropped every such row (137 of 413).
  const match = value.trim().match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})\s+(\d{1,2}):(\d{1,2})$/);
  if (!match) return null;

  const [, day, month, year, hour, minute] = match;
  const naiveUtc = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute));
  if (Number.isNaN(naiveUtc)) return null;

  const offsetMinutes = bucharestOffsetMinutesAt(naiveUtc);
  return new Date(naiveUtc - offsetMinutes * 60_000);
}

function bucharestOffsetMinutesAt(approxUtcMs: number): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Europe/Bucharest',
    timeZoneName: 'shortOffset',
  }).formatToParts(new Date(approxUtcMs));

  const offsetLabel = parts.find((part) => part.type === 'timeZoneName')?.value ?? 'GMT+2';
  const match = offsetLabel.match(/GMT([+-]\d+)/);
  return match ? Number(match[1]) * 60 : 120;
}
