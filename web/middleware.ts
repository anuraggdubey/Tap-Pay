import { next, waitUntil } from '@vercel/functions';
import { track } from '@vercel/analytics/server';
import release from './public/download/release.json';
import { isDirectApkDownload } from './src/lib/directApkDownload';

export const config = {
  matcher: ['/download/TapPay.apk'],
};

/**
 * Count shared or typed links to the existing APK URL, then continue to the
 * static file. The public path and Content-Disposition headers stay as they are.
 * Failures here must never stop the download.
 */
export default async function middleware(request: Request) {
  if (isDirectApkDownload(request)) {
    const pending = track(
      'apk_download',
      { source: 'direct', version: release.version },
      { request },
    ).catch(error => {
      console.error('[analytics] direct apk download', error);
    });
    try {
      waitUntil(pending);
    } catch (error) {
      console.error('[analytics] waitUntil unavailable', error);
    }
    // Don't hold the APK response open if analytics is slow or unreachable.
    await Promise.race([
      pending,
      new Promise<void>(resolve => {
        setTimeout(resolve, 1500);
      }),
    ]);
  }
  return next();
}
