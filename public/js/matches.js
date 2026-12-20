// Turns match data (in The Blue Alliance's shape) into our team's match list.

export const teamKey = (team) => `frc${String(team).replace(/^frc/, '')}`;
export const teamNumber = (key) => String(key).replace(/^frc/, '');

const LEVEL_ORDER = { qm: 0, ef: 1, qf: 2, sf: 3, f: 4 };

/**
 * A short id and the label the pit crew writes on the sheet:
 * qualification 13 -> "Q13", playoff bracket match 7 -> "M7", final 2 -> "F2".
 * Older events with best-of-three rounds get labels such as "QF2-1".
 */
export function matchSlot(match) {
  const level = match.comp_level;
  const set = match.set_number ?? 1;
  const number = match.match_number;
  if (level === 'qm') return { id: `qm${number}`, label: `Q${number}` };
  if (level === 'f') return { id: `f${number}`, label: `F${number}` };
  if (level === 'sf' && number === 1) return { id: `sf${set}`, label: `M${set}` };
  return { id: `${level}${set}m${number}`, label: `${String(level).toUpperCase()}${set}-${number}` };
}

/**
 * The matches one team plays, in playing order. Each is
 * { id, label, level, time, played, side, station, partners, opponents, ourScore, theirScore }.
 * `time` is Unix seconds (actual start if known, otherwise scheduled) or null.
 */
export function teamMatches(matches, team) {
  const us = teamKey(team);
  const out = [];
  for (const match of matches ?? []) {
    const red = match.alliances?.red?.team_keys ?? [];
    const blue = match.alliances?.blue?.team_keys ?? [];
    const side = red.includes(us) ? 'red' : blue.includes(us) ? 'blue' : null;
    if (!side) continue;
    const ours = side === 'red' ? red : blue;
    const theirs = side === 'red' ? blue : red;
    const ourScore = match.alliances[side].score ?? -1;
    const theirScore = match.alliances[side === 'red' ? 'blue' : 'red'].score ?? -1;
    out.push({
      ...matchSlot(match),
      level: match.comp_level,
      number: match.comp_level === 'sf' ? (match.set_number ?? 1) * 10 + match.match_number : match.match_number,
      time: match.actual_time ?? match.predicted_time ?? match.time ?? null,
      played: ourScore >= 0 && theirScore >= 0,
      side,
      station: ours.indexOf(us) + 1,
      partners: ours.filter((t) => t !== us).map(teamNumber),
      opponents: theirs.map(teamNumber),
      ourScore,
      theirScore,
    });
  }
  return out.sort(
    (a, b) =>
      (LEVEL_ORDER[a.level] ?? 9) - (LEVEL_ORDER[b.level] ?? 9) || a.number - b.number,
  );
}

/** The first match without a result, or null when every match is played. */
export function nextMatch(list) {
  return list.find((m) => !m.played) ?? null;
}
