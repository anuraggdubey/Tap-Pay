import React from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  Check,
  Download,
  ShieldCheck,
} from 'lucide-react';
import { Navbar } from '../components/Navbar';
import { Footer } from '../components/Footer';
import { PhonePreview } from '../components/PhonePreview';
import { DemoVideoSection } from '../components/DemoVideoSection';
import { APK_DOWNLOAD_PATH, APK_RELEASE, APP_SCREENS } from '../config';
import { trackApkDownload } from '../lib/analytics';

export default function DownloadPage() {
  return (
    <div className="site-page">
      <Navbar />
      <main id="main">
        <section className="site-container download-hero">
          <div className="download-copy">
            <span className="eyebrow">
              <i className="status-dot" /> AVAILABLE FOR ANDROID
            </span>
            <h1>
              In your pocket.
              <br />
              <span>Out of your way.</span>
            </h1>
            <p className="hero-lede">
              Meet your new everyday payment app. A familiar feel, a clear
              review, and Solana underneath it all.
            </p>
            <a
              className="button"
              href={APK_DOWNLOAD_PATH}
              download="TapPay.apk"
              onClick={() => trackApkDownload('download-page')}
            >
              <Download size={18} /> Download TapPay.apk <ArrowDown size={17} />
            </a>
            <p className="download-file-note">
              Version {APK_RELEASE.version} ·{' '}
              {(APK_RELEASE.sizeBytes / 1_000_000).toFixed(1)} MB · Android{' '}
              {APK_RELEASE.minAndroid}+
            </p>
            <div className="download-verified">
              <ShieldCheck size={17} />
              <span>
                Signed Android release. Installs as <strong>TapPay.</strong>
              </span>
            </div>
            <div className="network-note">
              <span className="eyebrow">A NOTE BEFORE YOU START</span>
              <p>
                This build runs on Solana devnet. Use test SOL and devnet USDC;
                mainnet payments aren’t enabled.
              </p>
            </div>
          </div>
          <div className="download-art">
            <div className="download-art-top">
              <img
                src="/tappay-wallet-icon.png"
                width="40"
                height="40"
                alt="TapPay app icon"
              />
              <span>TAPPAY FOR ANDROID</span>
              <span>v{APK_RELEASE.version}</span>
            </div>
            <PhonePreview
              src={APP_SCREENS.home}
              alt="TapPay Android wallet home"
              eager
            />
            <div className="download-art-bottom">
              <Check size={15} /> Your next payment starts here.
            </div>
          </div>
        </section>
        <section className="section install-section site-container">
          <div className="section-heading">
            <div>
              <span className="eyebrow">THREE SMALL STEPS</span>
              <h2>
                Make yourself
                <br />
                at home.
              </h2>
            </div>
            <Link className="text-link" to="/docs">
              Read the full guide <ArrowUpRight size={16} />
            </Link>
          </div>
          <ol className="install-grid">
            <li>
              <span>01</span>
              <h3>Install the app.</h3>
              <p>
                Open TapPay.apk. If Android asks, allow your browser to install
                apps, then look for the TapPay name and T logo.
              </p>
            </li>
            <li>
              <span>02</span>
              <h3>Bring your wallet.</h3>
              <p>
                Create or import a wallet, or choose Import Wallet → Import
                External Wallet to connect through Mobile Wallet Adapter.
              </p>
            </li>
            <li>
              <span>03</span>
              <h3>Try a small payment.</h3>
              <p>
                Add devnet SOL for fees. Find a friend by tap, QR or @username,
                review the payment and approve.
              </p>
              <a
                className="text-link"
                href="https://faucet.solana.com/"
                target="_blank"
                rel="noreferrer"
              >
                Get devnet SOL <ArrowUpRight size={13} />
              </a>
            </li>
          </ol>
          <div className="install-footnote">
            NFC is optional. Taps need two compatible phones; QR, usernames and
            addresses work without it. Keep your recovery phrase before
            uninstalling an older wallet installation.
          </div>
        </section>
        <section className="site-container release-details">
          <details>
            <summary>
              <span>
                <ShieldCheck size={18} /> A download you can verify
              </span>
              <span className="detail-plus">+</span>
            </summary>
            <div className="release-details-body">
              <dl>
                <div>
                  <dt>Package</dt>
                  <dd>{APK_RELEASE.packageName}</dd>
                </div>
                <div>
                  <dt>Version</dt>
                  <dd>
                    {APK_RELEASE.version} · code {APK_RELEASE.versionCode}
                  </dd>
                </div>
                <div>
                  <dt>SHA-256</dt>
                  <dd className="checksum">{APK_RELEASE.sha256}</dd>
                </div>
              </dl>
              <div className="release-links">
                <a className="text-link" href="/download/release.json">
                  Release details <ArrowRight size={14} />
                </a>
              </div>
            </div>
          </details>
        </section>
        <DemoVideoSection />
      </main>
      <Footer />
    </div>
  );
}
