import { track } from '@vercel/analytics';
import { APK_RELEASE } from '../config';

/** Click locations for the `apk_download` custom event. */
export type ApkDownloadSource =
  | 'navbar'
  | 'hero'
  | 'hero-release'
  | 'landing-cta'
  | 'footer'
  | 'docs-sidebar'
  | 'docs-requirements'
  | 'docs-end'
  | 'confirm'
  | 'download-page'
  | 'download-modal'
  | 'direct';

/**
 * Record a download click before the router or browser continues.
 * `track` only queues the event, so callers must not preventDefault.
 */
export function trackApkDownload(source: ApkDownloadSource) {
  track('apk_download', {
    source,
    version: APK_RELEASE.version,
  });
}
