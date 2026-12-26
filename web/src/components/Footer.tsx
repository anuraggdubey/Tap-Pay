import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';
import { BrandMark } from './BrandMark';
import { PROGRAM_URL } from '../config';
import { trackApkDownload } from '../lib/analytics';

export function Footer() {
  return (
    <footer className="site-footer">
      <div className="site-container">
        <div className="footer-top">
          <div>
            <Link to="/" className="brand">
              <BrandMark size={28} />
              <span>tappay</span>
            </Link>
            <p>
              A little less friction.
              <br />A little more everyday.
            </p>
          </div>
          <div className="footer-links">
            <div>
              <span>Explore</span>
              <Link to="/download" onClick={() => trackApkDownload('footer')}>
                Get the app
              </Link>
              <Link to="/#watch-demo">Watch demo</Link>
              <Link to="/#demo">App preview</Link>
            </div>
            <div>
              <span>Find out more</span>
              <Link to="/docs">Getting started</Link>
              <Link to="/docs#security">Wallet & safety</Link>
              <a href={PROGRAM_URL} target="_blank" rel="noreferrer">
                On-chain program <ArrowUpRight size={12} />
              </a>
            </div>
            <div>
              <span>Say hello</span>
              <a
                href="https://x.com/anuraggdubeyy"
                target="_blank"
                rel="noreferrer"
              >
                X / Twitter <ArrowUpRight size={12} />
              </a>
            </div>
          </div>
        </div>
        <div className="footer-wordmark" aria-hidden="true">
          <BrandMark size={120} />
          <span>tappay</span>
          <span className="footer-period">.</span>
        </div>
        <div className="footer-bottom">
          <span>© {new Date().getFullYear()} TapPay</span>
          <span>
            <i className="status-dot" /> Built for Android. Settled on Solana
            devnet.
          </span>
          <a
            href="https://www.coingecko.com/en/api"
            target="_blank"
            rel="noreferrer"
          >
            Price data by CoinGecko <ArrowUpRight size={12} />
          </a>
        </div>
      </div>
    </footer>
  );
}
