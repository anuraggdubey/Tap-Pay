/**
 * True when a request for the static APK was not started by an on-site click.
 * On-site clicks are already recorded in the browser, so counting them again
 * here would double the `apk_download` total. Shared or typed URLs have no
 * same-origin referrer and are the ones this check keeps.
 */
export function isDirectApkDownload(request: Request): boolean {
  if (request.method !== 'GET') return false;

  const range = request.headers.get('range');
  if (range && !/^bytes=0-/i.test(range)) return false;

  const fetchSite = request.headers.get('sec-fetch-site');
  if (fetchSite === 'same-origin' || fetchSite === 'same-site') return false;

  const referer = request.headers.get('referer');
  if (!referer) return true;
  try {
    return new URL(referer).origin !== new URL(request.url).origin;
  } catch {
    return true;
  }
}
