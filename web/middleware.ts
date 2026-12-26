import { next, waitUntil } from '@vercel/functions';
import { track } from '@vercel/analytics/server';
import { isDirectApkDownload } from './src/lib/directApkDownload.js';

const APK_VERSION = '1.0.3';

export const config = {
  matcher: ['/download/TapPay.apk'],
};

/**
 * Count shared or typed links to the existing APK URL, then continue to the
 * static file. The public path and Content-Disposition headers stay as they are.
 * Failures here must never stop the download.
 */
export default async function middleware(request: Request) {
  try {
    if (isDirectApkDownload(request)) {
      const pending = track(
        'apk_download',
        { source: 'direct', version: APK_VERSION },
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
  } catch (error) {
    console.error('[middleware] apk download', error);
  }
  return next();
}
