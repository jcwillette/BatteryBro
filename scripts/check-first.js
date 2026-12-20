// Live check of the FIRST API sign-in: `npm run check:first`.
//
// Reads FIRST_API_USERNAME and FIRST_API_KEY from the environment, asks FIRST
// for a team's events and its matches at one of them, and prints a summary.
// It never prints the username or key.
//
// Optional: TEAM (default 5687) and SEASON (default: this year, then last).

import { FirstError, fetchTeamEventMatches, fetchTeamEvents } from '../public/js/first.js';
import { nextMatch, teamMatches } from '../public/js/matches.js';

const credentials = {
  username: (process.env.FIRST_API_USERNAME ?? '').trim(),
  key: (process.env.FIRST_API_KEY ?? '').trim(),
};
const team = (process.env.TEAM ?? '5687').trim();

if (!credentials.username || !credentials.key) {
  console.log('SKIPPED: FIRST_API_USERNAME or FIRST_API_KEY is not set.');
  process.exit(process.env.REQUIRE_FIRST ? 1 : 0);
}

const thisYear = new Date().getFullYear();
const seasons = process.env.SEASON ? [Number(process.env.SEASON)] : [thisYear, thisYear - 1];

try {
  let events = [];
  let season;
  for (season of seasons) {
    events = await fetchTeamEvents(team, season, credentials);
    console.log(`Sign-in accepted. Season ${season}: FIRST lists ${events.length} event(s) for team ${team}.`);
    if (events.length) break;
  }
  if (!events.length) throw new FirstError(`No events found for team ${team}.`, 404);

  for (const e of events) console.log(`  ${e.key}  ${e.start_date} to ${e.end_date}  ${e.name}  [${e.timezone}]`);

  // The latest event that has started is the one most likely to have a schedule.
  const today = new Date().toISOString().slice(0, 10);
  const started = events.filter((e) => e.start_date <= today).sort((a, b) => a.start_date.localeCompare(b.start_date));
  const event = started.at(-1) ?? events[0];

  const matches = teamMatches(await fetchTeamEventMatches(team, event.key, credentials, event.timezone), team);
  const played = matches.filter((m) => m.played).length;
  console.log(`\n${event.name}: team ${team} has ${matches.length} matches, ${played} with results.`);
  for (const m of matches) {
    const when = m.time ? new Date(m.time * 1000).toISOString() : 'no time';
    console.log(`  ${m.label.padEnd(4)} ${when}  ${m.side} ${m.station}  ${m.played ? `${m.ourScore}-${m.theirScore}` : 'not played'}`);
  }
  console.log(`  Next match: ${nextMatch(matches)?.label ?? 'none (all played)'}`);
  console.log('\nPASSED: the FIRST API works with these sign-in details.');
} catch (error) {
  console.log(`FAILED: ${error.message}${error.status ? ` (HTTP ${error.status})` : ''}`);
  process.exit(1);
}
