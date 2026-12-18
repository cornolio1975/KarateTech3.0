const DEFAULT_CONSOLE_URL = 'https://ai-review.spsportdatasolution.org/';

type ReviewContext = {
  tournament?: string | null;
  tatami?: string | number | null;
  bout?: string | null;
};

export function buildAiVideoConsoleUrl(
  context: ReviewContext = {},
  configuredUrl = process.env.NEXT_PUBLIC_AI_VIDEO_CONSOLE_URL,
): string | null {
  try {
    const url = new URL(configuredUrl?.trim() || DEFAULT_CONSOLE_URL);
    const isLocalHttp = url.protocol === 'http:' &&
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if ((url.protocol !== 'https:' && !isLocalHttp) || url.username || url.password) {
      return null;
    }

    const { tournament, bout } = context;
    const tatami = String(context.tatami ?? '').replace(/^Tatami\s+/i, '');
    const safeId = /^[a-zA-Z0-9_-]{1,100}$/;
    url.hash = tournament && bout && safeId.test(tournament) &&
      safeId.test(bout) && /^[1-9]\d?$/.test(tatami)
      ? new URLSearchParams({ tournament, tatami, bout }).toString()
      : '';
    return url.href;
  } catch {
    return null;
  }
}
