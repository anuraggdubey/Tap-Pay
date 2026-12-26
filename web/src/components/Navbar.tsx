import React, { useEffect, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { ArrowUpRight, Menu, X } from 'lucide-react';
import { BrandMark } from './BrandMark';
import { trackApkDownload } from '../lib/analytics';

export function Navbar() {
  const [open, setOpen] = useState(false);
  const location = useLocation();
  useEffect(() => setOpen(false), [location]);
  useEffect(() => {
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, []);
  return (
    <header className="site-header">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <div className="site-container nav-inner">
        <Link to="/" className="brand" aria-label="TapPay home">
          <BrandMark size={31} />
          <span>tappay</span>
        </Link>
        <nav className="desktop-nav" aria-label="Main navigation">
          <Link to="/#how-it-works">The app</Link>
          <Link to="/#watch-demo">Watch demo</Link>
          <NavLink to="/docs">Guide</NavLink>
        </nav>
        <div className="nav-actions">
          <Link
            className="button button-small"
            to="/download"
            onClick={() => trackApkDownload('navbar')}
          >
            Get TapPay <ArrowUpRight size={15} />
          </Link>
          <button
            className="menu-toggle"
            aria-label={open ? 'Close menu' : 'Open menu'}
            aria-expanded={open}
            aria-controls="mobile-navigation"
            onClick={() => setOpen(!open)}
          >
            {open ? <X size={22} /> : <Menu size={22} />}
          </button>
        </div>
      </div>
      {open && (
        <nav
          className="mobile-nav site-container"
          id="mobile-navigation"
          aria-label="Mobile navigation"
        >
          <Link to="/#how-it-works">
            The app <ArrowUpRight size={17} />
          </Link>
          <Link to="/#watch-demo">
            Watch demo <ArrowUpRight size={17} />
          </Link>
          <Link to="/docs">
            Guide <ArrowUpRight size={17} />
          </Link>
        </nav>
      )}
    </header>
  );
}
