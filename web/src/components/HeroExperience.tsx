import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  Check,
  Pause,
  Play,
  Radio,
  RotateCcw,
} from 'lucide-react';
import { APP_SCREENS, APK_RELEASE } from '../config';
import { trackApkDownload } from '../lib/analytics';
import { PhonePreview } from './PhonePreview';

const steps = [
  'Bring it closer.',
  'Request received.',
  'You call the shot.',
  'And you’re on your way.',
];

export function HeroExperience({
  paused,
  onToggleMotion,
}: {
  paused: boolean;
  onToggleMotion: () => void;
}) {
  const [step, setStep] = useState(0);
  const stage = useRef<HTMLDivElement>(null);
  const pointerFrame = useRef(0);
  useEffect(() => {
    if (step === 0 || step === 3) return;
    if (paused) {
      setStep(3);
      return;
    }
    const timer = window.setTimeout(
      () => setStep(value => value + 1),
      step === 1 ? 1200 : 1800,
    );
    return () => window.clearTimeout(timer);
  }, [step, paused]);
  useEffect(() => () => cancelAnimationFrame(pointerFrame.current), []);
  useEffect(() => {
    if (paused) {
      cancelAnimationFrame(pointerFrame.current);
      stage.current?.style.setProperty('--pointer-x', '0deg');
      stage.current?.style.setProperty('--pointer-y', '0deg');
    }
  }, [paused]);

  return (
    <section
      className="kinetic-hero site-container"
      aria-labelledby="hero-title"
    >
      <div className="kinetic-copy">
        <Link
          to="/download"
          className="release-label"
          onClick={() => trackApkDownload('hero-release')}
        >
          <i className="status-dot" /> TAPPAY {APK_RELEASE.version} · MADE FOR
          ANDROID <ArrowUpRight size={13} />
        </Link>
        <h1 id="hero-title">
          <span className="hero-line">
            <span>Tap. Pay.</span>
          </span>
          <span className="hero-line">
            <span>On your</span>
          </span>
          <span className="hero-line hero-line-blue">
            <span>
              way.
              <i className="heading-spark" aria-hidden="true">
                ✳
              </i>
            </span>
          </span>
        </h1>
        <p className="hero-lede">
          Life moves. Your payments should too. Send SOL or USDC with a tap, a
          QR or an @username.
        </p>
        <div className="hero-buttons">
          <Link
            className="button"
            to="/download"
            onClick={() => trackApkDownload('hero')}
          >
            Get TapPay <ArrowUpRight size={18} />
          </Link>
          <Link className="button button-quiet" to="/#watch-demo">
            See it in action <Play size={14} />
          </Link>
        </div>
        <p className="hero-note">
          Made for Seeker. Open to Android.{' '}
          <span>Solana devnet · Test funds only.</span>
        </p>
        <a className="hero-scroll-link" href="#how-it-works">
          <ArrowDown size={14} /> A little less friction. Keep scrolling.
        </a>
      </div>
      <div className="kinetic-visual">
        <div
          ref={stage}
          className={`tap-stage tap-step-${step}`}
          onPointerMove={event => {
            if (paused || event.pointerType !== 'mouse') return;
            const bounds = event.currentTarget.getBoundingClientRect();
            const x = (event.clientX - bounds.left) / bounds.width - 0.5;
            const y = (event.clientY - bounds.top) / bounds.height - 0.5;
            cancelAnimationFrame(pointerFrame.current);
            pointerFrame.current = requestAnimationFrame(() => {
              stage.current?.style.setProperty('--pointer-x', `${x * 9}deg`);
              stage.current?.style.setProperty('--pointer-y', `${-y * 7}deg`);
            });
          }}
          onPointerLeave={() => {
            cancelAnimationFrame(pointerFrame.current);
            stage.current?.style.setProperty('--pointer-x', '0deg');
            stage.current?.style.setProperty('--pointer-y', '0deg');
          }}
        >
          <div className="tap-stage-top">
            <span>
              <Radio size={13} /> A SMALL TAP. A GOOD DAY.
            </span>
            <span>0{step + 1} / 04</span>
          </div>
          <span className="tap-backdrop-word" aria-hidden="true">
            tap.
          </span>
          <div className="tap-orbits" aria-hidden="true">
            <i />
            <i />
            <i />
          </div>
          <div className="tap-product-plane">
            <div className="tap-phone-back">
              <PhonePreview
                src={APP_SCREENS.home}
                alt="TapPay home with balances and payment options"
                eager
              />
            </div>
            <div className="tap-phone-front">
              <PhonePreview
                key={step < 3 ? 'review' : 'receipt'}
                src={step < 3 ? APP_SCREENS.review : APP_SCREENS.receipt}
                alt={
                  step < 3
                    ? 'Illustrative TapPay payment review for 25 USDC'
                    : 'Illustrative TapPay receipt for 25 USDC'
                }
                eager
              />
            </div>
            <div className="tap-signal" aria-hidden="true">
              {step === 3 ? <Check size={27} /> : <Radio size={27} />}
              <i />
            </div>
            <div className={`tap-ticket ${step === 3 ? 'is-paid' : ''}`}>
              <span className="tap-ticket-icon">
                {step === 3 ? <Check size={17} /> : <ArrowUpRight size={17} />}
              </span>
              <span>
                <strong>
                  {step === 3 ? 'Nice. That’s paid.' : 'Coffee? Your treat.'}
                </strong>
                <small>
                  {step === 3
                    ? '25 USDC · Sample receipt'
                    : '25 USDC · Illustrative preview'}
                </small>
              </span>
              <span className="ticket-spark" aria-hidden="true">
                ✳
              </span>
            </div>
          </div>
          <div className="tap-stage-bottom">
            <span>YOU REVIEW. YOU APPROVE.</span>
            <span>SOL / USDC</span>
          </div>
        </div>
        <div className="tap-playbar">
          <div className="tap-step-copy" aria-live="polite">
            <span className="tap-step-number">0{step + 1}</span>
            <span>{steps[step]}</span>
          </div>
          <button
            type="button"
            className="try-tap"
            disabled={step === 1 || step === 2}
            onClick={() => setStep(step === 3 ? 0 : paused ? 3 : 1)}
          >
            {step === 3 ? (
              <>
                Replay <RotateCcw size={14} />
              </>
            ) : step > 0 ? (
              <>
                Previewing <Radio size={14} />
              </>
            ) : (
              <>
                Try a tap <ArrowRight size={15} />
              </>
            )}
          </button>
        </div>
        <div className="hero-motion-row">
          <span>INTERACTIVE PREVIEW · NO FUNDS MOVE</span>
          <button type="button" onClick={onToggleMotion} aria-pressed={!paused}>
            {paused ? <Play size={11} /> : <Pause size={11} />}
            {paused ? 'Play motion' : 'Pause motion'}
          </button>
        </div>
      </div>
    </section>
  );
}
