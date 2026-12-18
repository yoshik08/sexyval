// Error text as a player sees it (Android audit AND-006). Services throw HttpError("HTTP 503 on /pd/…/<puuid>") and
// network errors ("fetch failed", "ETIMEDOUT") whose text reached error notes and toasts unchanged: Riot's paths, the
// player's id and Node/WebView jargon. Everything shown in the UI goes through this; plain copy passes unchanged.

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** Plain copy for Riot's HTTP status. */
export function riotStatusText(status: number): string {
  if (status === 400 || status === 401 || status === 403) return 'Riot didn’t accept the sign-in just now. Try again in a minute.';
  if (status === 404) return 'Riot has nothing for this right now (error 404).';
  if (status === 408) return 'Riot took too long to answer. Try again in a minute.';
  if (status === 429) return 'Riot is limiting requests right now. Try again in a minute.';
  if (status >= 500) return `Riot is having trouble (error ${status}). Try again in a minute.`;
  return `Riot answered with error ${status}. Try again in a minute.`;
}

export function plainError(raw: unknown): string {
  const text = String((raw as Error)?.message ?? raw ?? '').trim();
  const http = /\bHTTP (\d{3}) on \//.exec(text);
  if (http) return riotStatusText(Number(http[1]));
  if (/fetch failed|failed to fetch|network ?error|ECONN\w*|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket hang up|timed? ?out|aborted/i.test(text)) {
    return 'Riot couldn’t be reached. Check your connection and try again.';
  }
  if (!text) return 'Something went wrong. Try again.';
  // Ids mean nothing to a player and are private: never show one.
  return text.replace(UUID, '…');
}
