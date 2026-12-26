import React, { useState, FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Loader2 } from 'lucide-react';
import { joinWaitlist } from '../services/waitlist';
import { Turnstile } from '../components/Turnstile';

const MARQUEE_ITEMS = [
  'EARLY ACCESS',
  'NFC TAP PAY',
  'SOLANA',
  'ANDROID BUILD',
  'SOLANA DEVNET',
  'PRODUCT UPDATES',
];

export default function WaitlistPage() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);
  const [token, setToken] = useState('');
  const [captchaVersion, setCaptchaVersion] = useState(0);
  const siteKey = import.meta.env.VITE_TURNSTILE_SITE_KEY || '';

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const result = await joinWaitlist(name, email, token);
      if (result.ok) {
        setDone(true);
      } else {
        setError(result.message);
      }
    } catch {
      setError('Unable to join the waitlist. Please try again later.');
    } finally {
      setLoading(false);
      setToken('');
      setCaptchaVersion(version => version + 1);
    }
  };

  return (
    <div className="waitlist-page">
      <div className="waitlist-shell">
        <header className="waitlist-topbar">
          <Link to="/" className="waitlist-logo">
            <svg
              width="28"
              height="30"
              viewBox="0 0 100 100"
              fill="currentColor"
              aria-hidden
            >
              <path d="M4 8H96L84.4 33H15.6ZM40.8 39H66V68L48.6 87H31.2L40.8 68Z" />
            </svg>
            tappay
          </Link>
          <Link to="/" className="waitlist-back">
            ← Back to site
          </Link>
        </header>

        <div className="waitlist-marquee-wrap" aria-hidden>
          <div className="waitlist-marquee-track">
            {[...MARQUEE_ITEMS, ...MARQUEE_ITEMS].map((item, i) => (
              <span key={`${item}-${i}`}>{item}</span>
            ))}
          </div>
        </div>

        <div className="waitlist-main">
          <div>
            <h1 className="waitlist-headline">
              <em>Keep in touch.</em>
              Good things ahead.
            </h1>
            <p className="waitlist-lede">
              Get occasional TapPay updates. The Android devnet build is already
              available from the download page.
            </p>
          </div>

          <div className="waitlist-form-panel">
            {done ? (
              <div className="waitlist-success">
                <div className="waitlist-success-icon">✓</div>
                <h3>Check your inbox.</h3>
                <p>
                  We sent a confirmation link to your email. Click it to finish
                  joining. The link expires in 24 hours.
                </p>
              </div>
            ) : (
              <>
                <h2>Join waitlist</h2>
                <p>
                  Name + email. We&apos;ll keep you posted on what&apos;s next
                  for TapPay.
                </p>
                <form onSubmit={onSubmit}>
                  <div className="waitlist-field">
                    <label htmlFor="waitlist-name">Full name</label>
                    <input
                      id="waitlist-name"
                      name="name"
                      type="text"
                      autoComplete="name"
                      placeholder="Anurag Dubey"
                      value={name}
                      onChange={e => setName(e.target.value)}
                      required
                      minLength={2}
                      maxLength={100}
                      disabled={loading}
                    />
                  </div>
                  <div className="waitlist-field">
                    <label htmlFor="waitlist-email">Email</label>
                    <input
                      id="waitlist-email"
                      name="email"
                      type="email"
                      maxLength={254}
                      autoComplete="email"
                      placeholder="you@email.com"
                      value={email}
                      onChange={e => setEmail(e.target.value)}
                      required
                      disabled={loading}
                    />
                  </div>
                  {siteKey ? (
                    <Turnstile
                      key={captchaVersion}
                      siteKey={siteKey}
                      onToken={setToken}
                    />
                  ) : (
                    <p role="alert">
                      Waitlist signup is currently unavailable.
                    </p>
                  )}
                  {error && (
                    <p className="waitlist-error" role="alert">
                      {error}
                    </p>
                  )}
                  <button
                    type="submit"
                    className="waitlist-submit"
                    disabled={loading || !token || !siteKey}
                  >
                    {loading ? (
                      <>
                        <Loader2 size={18} className="spin" />
                        Saving…
                      </>
                    ) : (
                      <>
                        Reserve my spot
                        <ArrowRight size={18} />
                      </>
                    )}
                  </button>
                </form>
                <p className="waitlist-fine">
                  By joining, you agree to receive a confirmation email and one
                  launch email from TapPay. You are only added after you
                  confirm. Stored securely in our Supabase backend.
                </p>
              </>
            )}
          </div>
        </div>
      </div>

      <style>{`
        .spin {
          animation: wl-spin 0.8s linear infinite;
        }
        @keyframes wl-spin {
          to { transform: rotate(360deg); }
        }
      `}</style>
    </div>
  );
}
