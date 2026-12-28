import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import ReactGA from 'react-ga4';

export default function AnalyticsTracker() {
  const location = useLocation();

  useEffect(() => {
    const gaMeasurementId = import.meta.env.VITE_GA_MEASUREMENT_ID || "G-7T950VPZMF";
    if (gaMeasurementId) {
      try {
        ReactGA.send({ hitType: "pageview", page: location.pathname + location.search });
      } catch (err) {
        console.warn("Analytics pageview skipped:", err);
      }
    }
  }, [location]);

  return null;
}
