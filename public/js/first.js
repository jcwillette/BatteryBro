// Client for the official FIRST FRC Events API v3.0.
// Docs: https://frc-api-docs.firstinspires.org/
//
// Every answer is converted to the shape The Blue Alliance (TBA) uses, so the
// rest of the page works the same whichever source the data came from.

const BASE_URL = 'https://frc-api.firstinspires.org/v3.0';

export class FirstError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'FirstError';
    this.status = status;
  }
}

/** FIRST uses HTTP Basic sign-in: "username:key", base64 encoded. */
export function authHeader({ username, key }) {
  return `Basic ${btoa(`${username}:${key}`)}`;
}

async function get(path, credentials) {
  let response;
  try {
    response = await fetch(`${BASE_URL}${path}`, {
      headers: { Authorization: authHeader(credentials), Accept: 'application/json' },
    });
  } catch {
    throw new FirstError('Could not reach FIRST. Check the internet connection.', 0);
  }
  if (response.status === 401) {
    throw new FirstError('FIRST rejected the username or key. Check them in Settings.', 401);
  }
  if (response.status === 404) {
    throw new FirstError('FIRST has no record of that team or event.', 404);
  }
  if (!response.ok) {
    throw new FirstError(`FIRST returned an error (HTTP ${response.status}).`, response.status);
  }
  return response.json();
}

// ---------- time ----------

// FIRST gives times as the clock time at the venue with no time zone attached,
// plus the venue's time zone under its Windows name. These are the zones FRC
// events are commonly held in; anything else falls back to the device's zone.
const TIME_ZONES = {
  'Hawaiian Standard Time': 'Pacific/Honolulu',
  'Alaskan Standard Time': 'America/Anchorage',
  'Pacific Standard Time': 'America/Los_Angeles',
  'US Mountain Standard Time': 'America/Phoenix',
  'Mountain Standard Time': 'America/Denver',
  'Central Standard Time': 'America/Chicago',
  'Canada Central Standard Time': 'America/Regina',
  'Eastern Standard Time': 'America/New_York',
  'US Eastern Standard Time': 'America/Indiana/Indianapolis',
  'Atlantic Standard Time': 'America/Halifax',
  'Central Standard Time (Mexico)': 'America/Mexico_City',
  'E. South America Standard Time': 'America/Sao_Paulo',
  'Turkey Standard Time': 'Europe/Istanbul',
  'Israel Standard Time': 'Asia/Jerusalem',
  'China Standard Time': 'Asia/Shanghai',
  'Taipei Standard Time': 'Asia/Taipei',
  'AUS Eastern Standard Time': 'Australia/Sydney',
};

/** How far a zone is ahead of UTC at a given instant, in milliseconds. */
function zoneOffsetMs(zone, instantMs) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(new Date(instantMs));
  const at = Object.fromEntries(parts.map((p) => [p.type, Number(p.value)]));
  const wall = Date.UTC(at.year, at.month - 1, at.day, at.hour, at.minute, at.second);
  return wall - Math.floor(instantMs / 1000) * 1000;
}

/**
 * Venue clock time such as "2026-03-06T10:11:35.9" -> Unix seconds, or null.
 * `windowsZone` is the event's time zone as FIRST names it. If it is missing
 * or not in the table above, the device's own time zone is assumed.
 */
export function venueTimeToUnix(text, windowsZone) {
  const found = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)(?::(\d\d))?/.exec(text ?? '');
  if (!found) return null;
  const [year, month, day, hour, minute, second = 0] = found.slice(1).map(Number);
  const zone = TIME_ZONES[windowsZone];
  if (!zone) {
    return Math.floor(new Date(year, month - 1, day, hour, minute, second).getTime() / 1000);
  }
  const asUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  let instant = asUtc - zoneOffsetMs(zone, asUtc);
  instant = asUtc - zoneOffsetMs(zone, instant); // second pass settles daylight-saving edges
  return Math.floor(instant / 1000);
}

// ---------- converting to the TBA shape ----------

/** "2027mepin" -> { season: "2027", code: "MEPIN" } */
export function splitEventKey(eventKey) {
  const found = /^(\d{4})(.+)$/.exec(String(eventKey));
  if (!found) throw new FirstError('FIRST has no record of that team or event.', 404);
  return { season: found[1], code: found[2].toUpperCase() };
}

export function toTbaEvents(answer, season) {
  return (answer?.Events ?? []).map((e) => ({
    key: `${season}${String(e.code).toLowerCase()}`,
    name: e.name,
    start_date: String(e.dateStart ?? '').slice(0, 10),
    end_date: String(e.dateEnd ?? '').slice(0, 10),
    timezone: e.timezone ?? null,
  }));
}

function allianceTeams(teams, colour) {
  return (teams ?? [])
    .filter((t) => t.teamNumber && String(t.station).startsWith(colour))
    .sort((a, b) => String(a.station).localeCompare(String(b.station)))
    .map((t) => `frc${t.teamNumber}`);
}

/**
 * FIRST numbers playoff matches 1, 2, 3 ... through the bracket and then the
 * finals, and names each one in `description` ("Match 7 (R2)", "Final 1").
 * TBA files them as semi-final sets ("sf7m1") and final matches ("f1m2").
 */
export function playoffSlot(match) {
  const final = /final\s*(\d+)/i.exec(match.description ?? '');
  if (final) return { comp_level: 'f', set_number: 1, match_number: Number(final[1]) };
  const bracket = /match\s*(\d+)/i.exec(match.description ?? '');
  if (bracket) return { comp_level: 'sf', set_number: Number(bracket[1]), match_number: 1 };
  // No usable description: the double-elimination bracket has 13 matches, then the finals.
  if (match.matchNumber > 13) return { comp_level: 'f', set_number: 1, match_number: match.matchNumber - 13 };
  return { comp_level: 'sf', set_number: match.matchNumber, match_number: 1 };
}

/**
 * Merge FIRST's schedule (every match) with its results (played matches only)
 * into TBA-style matches. `level` is 'qm' for qualification or 'playoff'.
 */
export function toTbaMatches(scheduleAnswer, resultsAnswer, eventKey, windowsZone, level = 'qm') {
  const results = new Map((resultsAnswer?.Matches ?? []).map((m) => [m.matchNumber, m]));
  return (scheduleAnswer?.Schedule ?? []).map((s) => {
    const result = results.get(s.matchNumber);
    const played = Number.isFinite(result?.scoreRedFinal) && Number.isFinite(result?.scoreBlueFinal);
    const red = played ? result.scoreRedFinal : -1;
    const blue = played ? result.scoreBlueFinal : -1;
    let winner = '';
    if (played && red !== blue) winner = red > blue ? 'red' : 'blue';
    const slot = level === 'qm'
      ? { comp_level: 'qm', set_number: 1, match_number: s.matchNumber }
      : playoffSlot(s);
    const suffix = slot.comp_level === 'qm'
      ? `qm${slot.match_number}`
      : `${slot.comp_level}${slot.set_number}m${slot.match_number}`;
    return {
      key: `${eventKey}_${suffix}`,
      ...slot,
      alliances: {
        red: { team_keys: allianceTeams(s.teams, 'Red'), score: red },
        blue: { team_keys: allianceTeams(s.teams, 'Blue'), score: blue },
      },
      winning_alliance: winner,
      time: venueTimeToUnix(s.startTime, windowsZone),
      predicted_time: null,
      actual_time: venueTimeToUnix(result?.actualStartTime, windowsZone),
    };
  });
}

// ---------- requests ----------

export async function fetchTeamEvents(team, year, credentials) {
  const number = String(team).replace(/^frc/, '');
  return toTbaEvents(await get(`/${year}/events?teamNumber=${number}`, credentials), year);
}

/**
 * One team's matches at an event: qualification and playoff, in TBA's shape.
 * The playoff schedule does not exist until alliances are picked, so a failure
 * there just means "no playoff matches yet".
 */
export async function fetchTeamEventMatches(team, eventKey, credentials, windowsZone) {
  const { season, code } = splitEventKey(eventKey);
  const number = String(team).replace(/^frc/, '');
  const ask = (kind, level) =>
    get(`/${season}/${kind}/${code}?tournamentLevel=${level}&teamNumber=${number}`, credentials);
  const [qualSchedule, qualResults] = await Promise.all([
    ask('schedule', 'Qualification'),
    ask('matches', 'Qualification'),
  ]);
  const [playoffSchedule, playoffResults] = await Promise.all([
    ask('schedule', 'Playoff').catch(() => null),
    ask('matches', 'Playoff').catch(() => null),
  ]);
  return [
    ...toTbaMatches(qualSchedule, qualResults, eventKey, windowsZone, 'qm'),
    ...toTbaMatches(playoffSchedule, playoffResults, eventKey, windowsZone, 'playoff'),
  ];
}
