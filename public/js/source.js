// Choosing where the data comes from: FIRST when it can be used, with
// The Blue Alliance (TBA) as the backup.

export const SOURCE_NAMES = { first: 'FIRST', tba: 'The Blue Alliance' };

/**
 * Ask FIRST; if that fails and a TBA key exists, ask TBA instead.
 *
 * `first` is { username, key } or null, `tbaKey` a string that may be empty.
 * `askFirst(credentials)` and `askTba(key)` do the actual requests.
 * Resolves to { value, source, firstError }, where firstError is the reason
 * FIRST was skipped over (null when FIRST answered or was not set up).
 */
export async function askWithBackup({ first, tbaKey, askFirst, askTba }) {
  let firstError = null;
  if (first) {
    try {
      return { value: await askFirst(first), source: 'first', firstError };
    } catch (error) {
      if (!tbaKey) throw error;
      firstError = error.message;
    }
  }
  return { value: await askTba(tbaKey), source: 'tba', firstError };
}
