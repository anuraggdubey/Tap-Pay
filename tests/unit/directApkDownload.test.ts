import { isDirectApkDownload } from '../../web/src/lib/directApkDownload';

function request(
  headers: Record<string, string> = {},
  method = 'GET',
): Request {
  return new Request('https://tappay-seeker.vercel.app/download/TapPay.apk', {
    method,
    headers,
  });
}

describe('direct APK download tracking', () => {
  it('counts a shared or typed link', () => {
    expect(isDirectApkDownload(request())).toBe(true);
    expect(
      isDirectApkDownload(
        request({
          'sec-fetch-site': 'cross-site',
          referer: 'https://example.com/share',
        }),
      ),
    ).toBe(true);
  });

  it('skips the click that the download page already recorded', () => {
    expect(
      isDirectApkDownload(
        request({
          'sec-fetch-site': 'same-origin',
          referer: 'https://tappay-seeker.vercel.app/download',
        }),
      ),
    ).toBe(false);
    expect(
      isDirectApkDownload(
        request({ referer: 'https://tappay-seeker.vercel.app/download' }),
      ),
    ).toBe(false);
  });

  it('ignores non-GET and resumed byte ranges', () => {
    expect(isDirectApkDownload(request({}, 'HEAD'))).toBe(false);
    expect(isDirectApkDownload(request({ range: 'bytes=1024-' }))).toBe(false);
    expect(isDirectApkDownload(request({ range: 'bytes=0-' }))).toBe(true);
  });
});
