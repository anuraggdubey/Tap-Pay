import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ArrowUpRight, BookOpen, Check } from 'lucide-react';
import { Navbar } from '../components/Navbar';
import { Footer } from '../components/Footer';
import { DocsDemoVideo } from '../components/DemoVideoSection';
import { APK_RELEASE, PROGRAM_URL } from '../config';
import { trackApkDownload } from '../lib/analytics';

const sections = [
  { id: 'overview', label: 'Start here' },
  { id: 'requirements', label: 'What you need' },
  { id: 'wallets', label: 'Your wallet' },
  { id: 'tap-pay', label: 'Tap, scan or send' },
  { id: 'receive-tap', label: 'Receive a payment' },
  { id: 'tokens', label: 'Tokens & prices' },
  { id: 'security', label: 'Wallet & safety' },
  { id: 'contracts', label: 'On-chain receipts' },
  { id: 'troubleshooting', label: 'A little help' },
];

export default function DocsPage() {
  const [active, setActive] = useState('overview');
  useEffect(() => {
    const observer = new IntersectionObserver(
      entries => {
        const visible = entries.filter(entry => entry.isIntersecting);
        if (visible[0]) setActive(visible[0].target.id);
      },
      { rootMargin: '-15% 0px -65% 0px' },
    );
    sections.forEach(section => {
      const element = document.getElementById(section.id);
      if (element) observer.observe(element);
    });
    return () => observer.disconnect();
  }, []);
  return (
    <div className="site-page">
      <Navbar />
      <main id="main" className="site-container guide-page">
        <header className="guide-heading">
          <span className="eyebrow">
            <BookOpen size={14} /> THE TAPPAY GUIDE
          </span>
          <h1>Your first tap starts here.</h1>
          <p>Set up your wallet. Make a payment. Find your answers.</p>
        </header>
        <div className="guide-layout">
          <aside className="guide-sidebar">
            <span className="eyebrow">ON THIS PAGE</span>
            <nav aria-label="Guide sections">
              {sections.map(section => (
                <a
                  key={section.id}
                  className={active === section.id ? 'is-active' : ''}
                  href={`#${section.id}`}
                >
                  {section.label}
                </a>
              ))}
            </nav>
            <Link
              className="text-link"
              to="/download"
              onClick={() => trackApkDownload('docs-sidebar')}
            >
              Get the app <ArrowUpRight size={14} />
            </Link>
          </aside>
          <div className="guide-content">
            <section id="overview">
              <span className="eyebrow">01 / THE ESSENTIALS</span>
              <h2>Hello, TapPay.</h2>
              <p>
                TapPay is a native Android app for sending and receiving SOL and
                USDC on Solana. Share a payment request by NFC or QR, or send to
                a registered @username or wallet address. Review the details,
                approve the payment, and keep the receipt.
              </p>
              <div className="guide-notice">
                <i className="status-dot" />
                <p>
                  <strong>You’re trying the devnet build.</strong> Version{' '}
                  {APK_RELEASE.version} uses test funds. Devnet tokens have no
                  monetary value, and mainnet payments are not enabled.
                </p>
              </div>
              <DocsDemoVideo />
            </section>
            <section id="requirements">
              <span className="eyebrow">02 / BEFORE YOU BEGIN</span>
              <h2>Just the basics.</h2>
              <ul className="check-list">
                <li>
                  <Check size={17} /> Android {APK_RELEASE.minAndroid} or later,
                  on Seeker or another Android phone.
                </li>
                <li>
                  <Check size={17} /> An internet connection and devnet SOL for
                  transaction fees.
                </li>
                <li>
                  <Check size={17} /> A TapPay wallet or an MWA-compatible
                  Android wallet supporting devnet.
                </li>
                <li>
                  <Check size={17} /> For taps: two NFC-capable phones, with HCE
                  on the receiver.
                </li>
              </ul>
              <p>
                NFC is optional. QR, username and address payments work without
                it. This release targets Android; the website is a product
                preview, not a payment terminal.
              </p>
              <Link
                className="text-link"
                to="/download"
                onClick={() => trackApkDownload('docs-requirements')}
              >
                Download the signed APK <ArrowRight size={15} />
              </Link>
            </section>
            <section id="wallets">
              <span className="eyebrow">03 / MAKE IT YOURS</span>
              <h2>Your wallet, your way.</h2>
              <h3>Create or import in TapPay</h3>
              <p>
                Create a Solana wallet, or import an existing recovery phrase or
                Solana private key inside the Android app. Check the derived
                address before continuing. Your local wallet uses device
                authentication for access and approval.
              </p>
              <h3>Connect an external wallet</h3>
              <p>
                Choose <strong>Import Wallet → Import External Wallet</strong>{' '}
                to open an Android wallet through Mobile Wallet Adapter. Connect
                externally before creating a local wallet; an existing local
                wallet has its own unlock flow.
              </p>
              <p>
                The external wallet manages its keys and signing. On an
                emulator, you can use the official Fake Wallet with a stable
                test account.
              </p>
            </section>
            <section id="tap-pay">
              <span className="eyebrow">04 / MAKE A PAYMENT</span>
              <h2>A few ways to say paid.</h2>
              <h3>With a tap</h3>
              <ol>
                <li>The recipient opens Receive and prepares a request.</li>
                <li>
                  The payer opens Tap Pay. Hold the phones backs together with
                  NFC enabled.
                </li>
                <li>
                  Once the request arrives, check the recipient, amount, asset,
                  network and fee.
                </li>
                <li>
                  Approve through your connected wallet or protected local
                  wallet.
                </li>
              </ol>
              <p>
                NFC shares the request. Internet connectivity is still needed to
                settle the payment on Solana. This is phone-to-phone payment,
                not a bank card terminal integration.
              </p>
              <h3 id="username-pay">With a username or QR</h3>
              <p>
                Choose Send and select a QR, @username or address. A username
                resolves to a registered Solana address. Verify the recipient
                and payment details before approving. The native QR scanner
                opens the same review flow.
              </p>
              <h3 id="address-pay">With an address</h3>
              <p>
                Paste a valid Solana address, choose SOL or USDC and enter an
                amount. Check the address carefully. A verified receipt appears
                after settlement.
              </p>
            </section>
            <section id="receive-tap">
              <span className="eyebrow">05 / ON THE RECEIVING END</span>
              <h2>Make it easy to pay you.</h2>
              <p>
                Open Receive to share your personal payment QR or create an
                amount-specific request. Choose SOL, USDC or an INR-priced
                request. Keep the receiving screen open while another phone
                reads the request over NFC, or share the QR instead.
              </p>
              <p>
                Timed requests include network and expiry checks. The app
                updates your activity when the payment is verified on-chain.
              </p>
            </section>
            <section id="tokens">
              <span className="eyebrow">06 / KNOW THE AMOUNT</span>
              <h2>
                Familiar prices.
                <br />
                Clear amounts.
              </h2>
              <div className="guide-table">
                <table>
                  <thead>
                    <tr>
                      <th>Asset</th>
                      <th>In this release</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td>SOL</td>
                      <td>Native transfers and network fees on devnet.</td>
                    </tr>
                    <tr>
                      <td>USDC</td>
                      <td>
                        Circle devnet USDC transfers and payment requests.
                      </td>
                    </tr>
                    <tr>
                      <td>INR</td>
                      <td>
                        A pricing unit for requests, converted into a USDC
                        amount.
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p>
                CoinGecko prices are fetched through a server-side gateway. The
                app checks freshness before using a quote for payment. The final
                token amount is shown for approval; an INR request does not
                transfer rupees through a bank.
              </p>
              <p>
                <a
                  href="https://www.coingecko.com/en/api"
                  target="_blank"
                  rel="noreferrer"
                >
                  Price data by CoinGecko <ArrowUpRight size={13} />
                </a>
                . Arbitrary-token swaps and mainnet checkout are not enabled in
                this build.
              </p>
              <div id="network" className="guide-notice">
                <p>
                  <strong>Network: Solana devnet.</strong> Use devnet funds and
                  make sure your connected wallet supports this network.
                </p>
              </div>
            </section>
            <section id="security">
              <span className="eyebrow">07 / A LITTLE PEACE OF MIND</span>
              <h2>You stay in control.</h2>
              <p>
                Payment approval belongs to you. TapPay shows the recipient,
                amount and fees before signing. Keys are managed on your device
                or in your connected external wallet, rather than on TapPay’s
                servers.
              </p>
              <ul>
                <li>History is encrypted per wallet and network.</li>
                <li>
                  Passkey backups contain encrypted wallet data bound to the
                  matching credential.
                </li>
                <li>
                  A visible passkey alone does not prove its encrypted backup
                  was uploaded.
                </li>
                <li>
                  Device-only backups do not survive uninstall. Keep your
                  recovery phrase.
                </li>
              </ul>
              <p>
                Only enter recovery material in a wallet you trust. This website
                never asks for your recovery phrase or private key.
              </p>
            </section>
            <section id="contracts">
              <span className="eyebrow">08 / CHECK FOR YOURSELF</span>
              <h2>
                Receipts with a paper trail.
                <br />
                Minus the paper.
              </h2>
              <p>
                Payments use the deployed TapPay Anchor program on Solana
                devnet. Funds move directly between wallets; the program records
                a payer/reference receipt and rejects expired or repeated
                requests.
              </p>
              <p>
                Before showing a payment as confirmed, the app checks
                settlement, the recipient and the exact credited amount. Open
                the transaction from its receipt to inspect it on Solana
                Explorer.
              </p>
              <a
                className="button button-small"
                href={PROGRAM_URL}
                target="_blank"
                rel="noreferrer"
              >
                View the deployed program <ArrowUpRight size={15} />
              </a>
              <p className="guide-code">
                8XC7SEseRBVien2uGqvW8sEGLBW6FW5n3iQdqGTLNfwD
              </p>
            </section>
            <section id="troubleshooting">
              <span className="eyebrow">09 / WHEN YOU NEED A HAND</span>
              <h2>Let’s sort it out.</h2>
              <details className="faq-item">
                <summary>
                  The phones aren’t detecting a tap.<span>+</span>
                </summary>
                <p>
                  Enable NFC on both devices, keep the receiving screen open and
                  align the phones’ backs. Try repositioning them, or use the QR
                  option.
                </p>
              </details>
              <details className="faq-item">
                <summary>
                  A payment failed or was interrupted.<span>+</span>
                </summary>
                <p>
                  Check your SOL balance for fees, the payment asset balance and
                  your internet connection. Inspect History and the
                  transaction’s Explorer status before retrying an interrupted
                  payment.
                </p>
              </details>
              <details className="faq-item">
                <summary>
                  A username can’t be found.<span>+</span>
                </summary>
                <p>
                  Check the spelling and that the recipient registered the name
                  on the same network. You can also pay their address or scan
                  their QR.
                </p>
              </details>
              <details className="faq-item">
                <summary>
                  Android won’t update an older installation.<span>+</span>
                </summary>
                <p>
                  An older build may use a different signing key. Preserve your
                  recovery phrase or private key before uninstalling a wallet.
                  Never uninstall without a usable recovery method.
                </p>
              </details>
              <p id="community">
                Still need a hand? Find us at{' '}
                <a
                  href="https://x.com/anuraggdubeyy"
                  target="_blank"
                  rel="noreferrer"
                >
                  @anuraggdubeyy
                </a>
                .
              </p>
            </section>
          </div>
        </div>
        <section className="guide-end" id="testing">
          <span className="eyebrow">READY WHEN YOU ARE</span>
          <h2>Give it a tap.</h2>
          <Link
            className="button"
            to="/download"
            onClick={() => trackApkDownload('docs-end')}
          >
            Get TapPay for Android <ArrowUpRight size={16} />
          </Link>
        </section>
      </main>
      <Footer />
    </div>
  );
}
