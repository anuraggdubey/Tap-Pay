import React, { useState } from 'react';
import { ArrowRight, Check, RotateCcw } from 'lucide-react';
import { APP_SCREENS } from '../config';
import { PhonePreview } from './PhonePreview';

const scenes = [
  {
    title: 'Start with a person.',
    text: 'A tap, a QR, an @username. Pick the way that feels right, without passing a long wallet address around.',
    label: 'Your everyday wallet',
    image: APP_SCREENS.home,
    alt: 'TapPay home with balances, frequent recipients and payment options',
    action: 'Review a payment',
  },
  {
    title: 'Take a second. Check it.',
    text: 'The person. The amount. The fee. Everything you need is in one place before you approve the payment.',
    label: 'A clear payment review',
    image: APP_SCREENS.review,
    alt: 'TapPay review of a 25 USDC payment with recipient and network fee',
    action: 'See the receipt',
  },
  {
    title: 'Paid. And there’s proof.',
    text: 'A receipt you can come back to, with the transaction ready to open on Solana Explorer. Nothing left to guess.',
    label: 'A receipt worth keeping',
    image: APP_SCREENS.receipt,
    alt: 'TapPay payment receipt with recipient, sender and Explorer link',
    action: 'Play it again',
  },
];

export function PaymentDemo() {
  const [active, setActive] = useState(0);
  const scene = scenes[active];
  return (
    <section className="section walkthrough-section" id="how-it-works">
      <div className="site-container walkthrough-grid" id="demo">
        <div className="walkthrough-copy">
          <span className="eyebrow">LESS FUSS. MORE FLOW.</span>
          <h2>
            Feels familiar.
            <br />
            Works on Solana.
          </h2>
          <div
            className="scene-tabs"
            role="tablist"
            aria-label="Payment preview steps"
          >
            {scenes.map((item, index) => (
              <button
                id={`scene-tab-${index}`}
                role="tab"
                type="button"
                aria-selected={active === index}
                aria-controls="scene-panel"
                tabIndex={active === index ? 0 : -1}
                className={
                  active === index ? 'scene-tab is-active' : 'scene-tab'
                }
                key={item.title}
                onClick={() => setActive(index)}
                onKeyDown={event => {
                  if (
                    event.key === 'ArrowDown' ||
                    event.key === 'ArrowRight' ||
                    event.key === 'ArrowUp' ||
                    event.key === 'ArrowLeft'
                  ) {
                    event.preventDefault();
                    const next =
                      (active +
                        (event.key === 'ArrowDown' || event.key === 'ArrowRight'
                          ? 1
                          : 2)) %
                      scenes.length;
                    setActive(next);
                    document.getElementById(`scene-tab-${next}`)?.focus();
                  }
                }}
              >
                <span className="scene-number">
                  {active > index ? <Check size={16} /> : `0${index + 1}`}
                </span>
                <span>
                  <strong>{item.title}</strong>
                  {active === index && (
                    <span className="scene-description">{item.text}</span>
                  )}
                </span>
                <ArrowRight className="scene-arrow" size={17} />
              </button>
            ))}
          </div>
          <button
            className="text-link scene-next"
            onClick={() => setActive((active + 1) % scenes.length)}
          >
            {scene.action}{' '}
            {active === 2 ? <RotateCcw size={15} /> : <ArrowRight size={16} />}
          </button>
        </div>
        <div
          className="scene-stage"
          role="tabpanel"
          id="scene-panel"
          aria-labelledby={`scene-tab-${active}`}
        >
          <div className="scene-stage-top">
            <span>
              <i className="status-dot" /> APP PREVIEW
            </span>
            <span>0{active + 1} / 03</span>
          </div>
          <PhonePreview key={scene.image} src={scene.image} alt={scene.alt} />
          <div className="scene-stage-bottom" aria-live="polite">
            <strong>{scene.label}</strong>
            <span>Illustrative screens · sample amounts</span>
          </div>
        </div>
      </div>
    </section>
  );
}
