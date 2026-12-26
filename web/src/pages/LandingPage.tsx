import React from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  ArrowUpRight,
  AtSign,
  Fingerprint,
  Plus,
  QrCode,
  Radio,
  ShieldCheck,
} from 'lucide-react';
import { Navbar } from '../components/Navbar';
import { Footer } from '../components/Footer';
import { PhonePreview } from '../components/PhonePreview';
import { PaymentDemo } from '../components/PaymentDemo';
import { DemoVideoSection } from '../components/DemoVideoSection';
import { HeroExperience } from '../components/HeroExperience';
import { useSiteMotion } from '../hooks/useSiteMotion';
import { APP_SCREENS, APK_RELEASE, PROGRAM_URL } from '../config';
import { trackApkDownload } from '../lib/analytics';

const questions = [
  [
    'What do I need to get started?',
    'An Android phone running Android 7.0 or later, an internet connection and devnet SOL for fees. Create or import a wallet in TapPay, or connect a compatible Android wallet.',
  ],
  [
    'Do both phones need NFC?',
    'For phone-to-phone taps, yes: both phones need NFC, and the receiving phone needs HCE support. You can always use a QR, @username or wallet address instead. TapPay does not pay ordinary bank card terminals.',
  ],
  [
    'Which tokens can I use?',
    'The current build supports SOL and Circle devnet USDC. You can also create an INR request, which is converted into a USDC amount using fresh CoinGecko prices.',
  ],
  [
    'Is this using real money?',
    'This release runs on Solana devnet. Devnet tokens are for testing and have no monetary value. Mainnet payments are not enabled in this build.',
  ],
];

export default function LandingPage() {
  const { paused, toggleMotion } = useSiteMotion();
  return (
    <div className="site-page" data-motion={paused ? 'paused' : 'playing'}>
      <Navbar />
      <main id="main">
        <HeroExperience paused={paused} onToggleMotion={toggleMotion} />
        <div className="platform-strip site-container">
          <span>A small app. A solid foundation.</span>
          <div>
            <a href="https://solanamobile.com" target="_blank" rel="noreferrer">
              Solana Mobile <ArrowUpRight size={12} />
            </a>
            <span className="strip-divider" />
            <a href="https://solana.com" target="_blank" rel="noreferrer">
              Solana <ArrowUpRight size={12} />
            </a>
            <span className="strip-divider" />
            <a
              href="https://www.coingecko.com/en/api"
              target="_blank"
              rel="noreferrer"
            >
              Price data by CoinGecko <ArrowUpRight size={12} />
            </a>
          </div>
        </div>
        <PaymentDemo />
        <section className="section ways-section">
          <div className="site-container">
            <div className="section-heading">
              <div>
                <span className="eyebrow">HOWEVER YOU SAY HELLO</span>
                <h2>
                  There’s a way
                  <br />
                  to pay for that.
                </h2>
              </div>
              <p>
                Across the table or across the city.
                <br />
                The same simple payment flow.
              </p>
            </div>
            <div className="ways-grid">
              <article>
                <Radio size={27} strokeWidth={1.5} />
                <span className="eyebrow">01 / IN PERSON</span>
                <h3>
                  Bring your
                  <br />
                  phones together.
                </h3>
                <p>
                  Share a payment request with a tap. Review it, approve it, and
                  get back to your day.
                </p>
                <span className="method-label">
                  NFC tap to pay <ArrowUpRight size={14} />
                </span>
              </article>
              <article>
                <QrCode size={27} strokeWidth={1.5} />
                <span className="eyebrow">02 / IN A MOMENT</span>
                <h3>
                  Point. Scan.
                  <br />
                  You’re there.
                </h3>
                <p>
                  A personal payment QR is all you need. No copying, pasting or
                  comparing long addresses.
                </p>
                <span className="method-label">
                  Native QR scanning <ArrowUpRight size={14} />
                </span>
              </article>
              <article>
                <AtSign size={27} strokeWidth={1.5} />
                <span className="eyebrow">03 / FROM ANYWHERE</span>
                <h3>
                  Know their name?
                  <br />
                  You’re good.
                </h3>
                <p>
                  Find a registered @username, check the recipient and send. A
                  familiar way to pay a friend.
                </p>
                <span className="method-label">
                  Username payments <ArrowUpRight size={14} />
                </span>
              </article>
            </div>
          </div>
        </section>
        <section className="section wallet-section" id="security">
          <div className="site-container wallet-grid">
            <div className="account-art">
              <div className="account-art-heading">
                <Fingerprint size={24} strokeWidth={1.5} />
                <span>PERSONAL, BY DESIGN.</span>
              </div>
              <PhonePreview
                src={APP_SCREENS.account}
                alt="TapPay account information and protected recovery options"
              />
            </div>
            <div className="wallet-copy">
              <span className="eyebrow">YOUR WALLET. YOUR CALL.</span>
              <h2>
                Keep the keys.
                <br />
                Lose the hassle.
              </h2>
              <p>
                Create a wallet in TapPay, bring one you already have, or
                connect your Android wallet. You choose what feels right.
              </p>
              <div className="wallet-details">
                <div>
                  <ShieldCheck size={21} strokeWidth={1.5} />
                  <span>
                    <strong>You approve the payment.</strong>
                    <small>Review the details before your wallet signs.</small>
                  </span>
                </div>
                <div>
                  <Fingerprint size={21} strokeWidth={1.5} />
                  <span>
                    <strong>Protected on your device.</strong>
                    <small>Device authentication for your local wallet.</small>
                  </span>
                </div>
                <div>
                  <ArrowUpRight size={21} strokeWidth={1.5} />
                  <span>
                    <strong>A receipt you can check.</strong>
                    <small>Open the transaction on Solana Explorer.</small>
                  </span>
                </div>
              </div>
              <Link className="text-link" to="/docs#security">
                A closer look at your wallet <ArrowRight size={16} />
              </Link>
            </div>
          </div>
        </section>
        <DemoVideoSection />
        <section className="section faq-section" id="prerequisites">
          <div className="site-container faq-grid">
            <div>
              <span className="eyebrow">A FEW GOOD QUESTIONS</span>
              <h2>Glad you asked.</h2>
              <p>
                Here are the essentials.
                <br />
                There’s more in the{' '}
                <Link className="inline-link" to="/docs">
                  TapPay guide
                </Link>
                .
              </p>
            </div>
            <div>
              {questions.map(([question, answer]) => (
                <details className="faq-item" key={question}>
                  <summary>
                    {question}
                    <Plus size={19} />
                  </summary>
                  <p>{answer}</p>
                </details>
              ))}
            </div>
          </div>
        </section>
        <section className="download-callout site-container">
          <span className="eyebrow">A LITTLE LESS BETWEEN YOU AND PAID.</span>
          <h2>Good to go?</h2>
          <div>
            <Link
              className="button"
              to="/download"
              onClick={() => trackApkDownload('landing-cta')}
            >
              Get TapPay <ArrowUpRight size={18} />
            </Link>
            <Link className="text-link" to="/docs">
              Meet your new wallet <ArrowUpRight size={16} />
            </Link>
          </div>
          <p>Android {APK_RELEASE.minAndroid}+ · SOL & USDC · Solana devnet</p>
          <a
            className="callout-explorer"
            href={PROGRAM_URL}
            target="_blank"
            rel="noreferrer"
          >
            See the program on Explorer <ArrowUpRight size={13} />
          </a>
        </section>
      </main>
      <Footer />
    </div>
  );
}
