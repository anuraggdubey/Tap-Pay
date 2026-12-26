import React, { useState } from 'react';
import { ArrowUpRight, Play } from 'lucide-react';
import { APP_SCREENS, DEMO_VIDEO_ID, DEMO_VIDEO_URL } from '../config';
import { PhonePreview } from './PhonePreview';

function DemoPlayer() {
  const [playing, setPlaying] = useState(false);
  return (
    <div className={`demo-player${playing ? ' is-playing' : ''}`}>
      {playing ? (
        <iframe
          src={`https://www.youtube-nocookie.com/embed/${DEMO_VIDEO_ID}?autoplay=1&rel=0`}
          title="TapPay demo: wallet connection and Solana payment"
          allow="autoplay; encrypted-media; picture-in-picture"
          allowFullScreen
          referrerPolicy="strict-origin-when-cross-origin"
        />
      ) : (
        <button
          className="video-poster"
          onClick={() => setPlaying(true)}
          aria-label="Play the TapPay demo, 1 minute 43 seconds"
        >
          <div className="video-poster-copy">
            <span className="eyebrow">TAPPAY IN THE REAL WORLD</span>
            <strong>
              Small app.
              <br />
              Big on the details.
            </strong>
            <span className="video-play">
              <span>
                <Play size={19} fill="currentColor" />
              </span>{' '}
              Watch the film <small>01:43</small>
            </span>
          </div>
          <div className="video-poster-phones" aria-hidden="true">
            <PhonePreview src={APP_SCREENS.review} alt="" />
            <PhonePreview src={APP_SCREENS.receipt} alt="" />
          </div>
        </button>
      )}
    </div>
  );
}

export function DocsDemoVideo() {
  return (
    <figure className="docs-video">
      <DemoPlayer />
      <figcaption>
        See the wallet flow, payment review and receipt.{' '}
        <a href={DEMO_VIDEO_URL} target="_blank" rel="noreferrer">
          Watch on YouTube <ArrowUpRight size={13} />
        </a>
      </figcaption>
    </figure>
  );
}

export function DemoVideoSection() {
  return (
    <section id="watch-demo" className="section video-section">
      <div className="site-container">
        <div className="section-heading">
          <div>
            <span className="eyebrow">SEE IT FOR YOURSELF</span>
            <h2>
              A minute, a tap,
              <br />
              and you get it.
            </h2>
          </div>
          <p>
            No need to imagine it.
            <br />
            Watch the current Android app in action.
          </p>
        </div>
        <DemoPlayer />
        <div className="video-caption">
          <span>The current TapPay demo · 1 minute 43 seconds</span>
          <a
            className="text-link"
            href={DEMO_VIDEO_URL}
            target="_blank"
            rel="noreferrer"
          >
            Open on YouTube <ArrowUpRight size={15} />
          </a>
        </div>
      </div>
    </section>
  );
}
