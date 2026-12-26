import React, { useEffect } from 'react';
import { BrowserRouter, Routes, Route, useLocation } from 'react-router-dom';
import { Analytics, type BeforeSendEvent } from '@vercel/analytics/react';
import { SpeedInsights } from '@vercel/speed-insights/react';
import LandingPage from './pages/LandingPage';
import DownloadPage from './pages/DownloadPage';
import DocsPage from './pages/DocsPage';
import ConfirmPage from './pages/ConfirmPage';

function redactAnalyticsEvent(event: BeforeSendEvent): BeforeSendEvent {
  try {
    const url = new URL(event.url);
    if (!url.searchParams.has('token')) return event;
    url.searchParams.delete('token');
    return { ...event, url: url.toString() };
  } catch {
    return event;
  }
}

function ScrollToPage() {
  const { pathname, hash } = useLocation();
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (hash) document.getElementById(hash.slice(1))?.scrollIntoView();
      else window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    });
    return () => cancelAnimationFrame(frame);
  }, [pathname, hash]);
  return null;
}

function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route path="/download" element={<DownloadPage />} />
      <Route path="/docs" element={<DocsPage />} />
      <Route path="/confirm" element={<ConfirmPage />} />
    </Routes>
  );
}

function MeasuredRoutes() {
  const { pathname } = useLocation();
  return (
    <>
      <Analytics
        route={pathname}
        path={pathname}
        beforeSend={redactAnalyticsEvent}
      />
      <SpeedInsights route={pathname} />
      <ScrollToPage />
      <AppRoutes />
    </>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <MeasuredRoutes />
    </BrowserRouter>
  );
}
