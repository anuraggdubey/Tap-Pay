import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { confirmWaitlist } from '../services/waitlist';
import { Check } from 'lucide-react';
import { Navbar } from '../components/Navbar';
import { Footer } from '../components/Footer';
import { trackApkDownload } from '../lib/analytics';

type State = 'working' | 'done' | 'invalid' | 'error';

export default function ConfirmPage() {
  const [params] = useSearchParams();
  const [state, setState] = useState<State>('working');

  useEffect(() => {
    const token = params.get('token') ?? '';
    // Remove the single-use token from the address bar and history right away.
    window.history.replaceState(null, '', window.location.pathname);
    let cancelled = false;
    confirmWaitlist(token).then(result => {
      if (cancelled) {
        return;
      }
      setState(
        result.ok ? 'done' : result.error === 'invalid' ? 'invalid' : 'error',
      );
    });
    return () => {
      cancelled = true;
    };
    // The token is read once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="site-page">
      <Navbar />
      <main id="main" className="site-container confirmation-wrap">
        <div className="confirmation-card" role="status" aria-live="polite">
          {state === 'working' && (
            <>
              <h1>Confirming your email…</h1>
              <p>One moment.</p>
            </>
          )}
          {state === 'done' && (
            <div>
              <div className="confirmation-icon">
                <Check size={22} />
              </div>
              <h1>You&apos;re confirmed.</h1>
              <p>
                You&apos;re on the TapPay updates list. In the meantime, the
                Android devnet build is ready to try.
              </p>
            </div>
          )}
          {state === 'invalid' && (
            <>
              <h1>This link doesn&apos;t work</h1>
              <p>
                It may have expired or already been used. Please request a fresh
                confirmation link.
              </p>
            </>
          )}
          {state === 'error' && (
            <>
              <h1>Couldn&apos;t confirm right now</h1>
              <p>Please try the link again in a moment.</p>
            </>
          )}
          <Link
            to="/download"
            className="text-link"
            onClick={() => trackApkDownload('confirm')}
          >
            Explore TapPay →
          </Link>
        </div>
      </main>
      <Footer />
    </div>
  );
}
