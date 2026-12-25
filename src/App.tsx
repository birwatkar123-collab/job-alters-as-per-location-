import React, { useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  Bell,
  BellOff,
  Bookmark,
  Briefcase,
  Building2,
  CheckCircle2,
  ExternalLink,
  Globe,
  LogIn,
  LogOut,
  Mail,
  MapPin,
  Navigation,
  Phone,
  Radar,
  RefreshCw,
  Settings,
  ShieldCheck,
  Smartphone,
  Trash2,
} from 'lucide-react';
import { LiveMap } from './components/LiveMap';
import {
  OperationType,
  auth,
  db,
  getStandaloneBrowserUrl,
  handleFirestoreError,
  signInWithGoogle,
  signOutUser,
} from './firebase';
import {
  ALL_CATEGORIES,
  type AlertStatus,
  type JobScanResult,
  type MutedPlace,
  type NearbyPlace,
  type RegionMode,
  type SavedJobAlert,
  type ScanPreferences,
} from './types';

const DEFAULT_CENTER = { lat: 19.076, lng: 72.8777 }; // Mumbai default until GPS is granted
const DEFAULT_PREFS = {
  categories: [...ALL_CATEGORIES] as string[],
  keywords: '',
  regionMode: 'both' as RegionMode,
  radiusMeters: 500,
  dwellMinutes: 2,
  cooldownDays: 7,
};

type ActiveTab = 'radar' | 'alerts' | 'settings' | 'android';

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [showBrowserSignInLink, setShowBrowserSignInLink] = useState<boolean>(false);

  const [tab, setTab] = useState<ActiveTab>('radar');
  const [center, setCenter] = useState<{ lat: number; lng: number }>(DEFAULT_CENTER);
  const [userPosition, setUserPosition] = useState<{ lat: number; lng: number } | null>(null);

  const [places, setPlaces] = useState<NearbyPlace[]>([]);
  const [selectedPlace, setSelectedPlace] = useState<NearbyPlace | null>(null);
  const [jobScan, setJobScan] = useState<JobScanResult | null>(null);

  const [scanningLocation, setScanningLocation] = useState(false);
  const [scanningJobs, setScanningJobs] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [statusToast, setStatusToast] = useState<string | null>(null);

  const [notifPermission, setNotifPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    typeof window !== 'undefined' && 'Notification' in window
      ? window.Notification.permission
      : 'unsupported'
  );

  const [savedAlerts, setSavedAlerts] = useState<SavedJobAlert[]>([]);
  const [mutedPlaces, setMutedPlaces] = useState<MutedPlace[]>([]);
  const [alertFilter, setAlertFilter] = useState<'all' | AlertStatus>('all');

  const [categories, setCategories] = useState<string[]>(DEFAULT_PREFS.categories);
  const [keywords, setKeywords] = useState<string>(DEFAULT_PREFS.keywords);
  const [regionMode, setRegionMode] = useState<RegionMode>(DEFAULT_PREFS.regionMode);
  const [radiusMeters, setRadiusMeters] = useState<number>(DEFAULT_PREFS.radiusMeters);
  const [dwellMinutes, setDwellMinutes] = useState<number>(DEFAULT_PREFS.dwellMinutes);
  const [cooldownDays, setCooldownDays] = useState<number>(DEFAULT_PREFS.cooldownDays);

  const lastScanPayloadRef = useRef<string>('');

  useEffect(() => {
    let unsubAlerts: Unsubscribe | null = null;
    let unsubMuted: Unsubscribe | null = null;
    let unsubPrefs: Unsubscribe | null = null;

    const unsubAuth = onAuthStateChanged(auth, (currentUser) => {
      unsubAlerts?.();
      unsubMuted?.();
      unsubPrefs?.();
      unsubAlerts = null;
      unsubMuted = null;
      unsubPrefs = null;

      setUser(currentUser);
      if (!currentUser) {
        setSavedAlerts([]);
        setMutedPlaces([]);
        return;
      }

      const alertsQ = query(
        collection(db, 'jobAlerts'),
        where('ownerId', '==', currentUser.uid)
      );
      unsubAlerts = onSnapshot(
        alertsQ,
        (snap) => {
          const items: SavedJobAlert[] = snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<SavedJobAlert, 'id'>) }))
            .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
          setSavedAlerts(items);
        },
        (err) => {
          setErrorBanner('Could not load saved alerts. Check your sign-in session.');
          handleFirestoreError(err, OperationType.LIST, 'jobAlerts');
        }
      );

      const mutedQ = query(
        collection(db, 'mutedPlaces'),
        where('ownerId', '==', currentUser.uid)
      );
      unsubMuted = onSnapshot(
        mutedQ,
        (snap) => {
          const items: MutedPlace[] = snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<MutedPlace, 'id'>),
          }));
          setMutedPlaces(items);
        },
        (err) => {
          handleFirestoreError(err, OperationType.LIST, 'mutedPlaces');
        }
      );

      const prefRef = doc(db, 'scanPreferences', currentUser.uid);
      unsubPrefs = onSnapshot(
        prefRef,
        (snap) => {
          if (!snap.exists()) return;
          const data = snap.data() as Partial<ScanPreferences>;
          if (Array.isArray(data.categories) && data.categories.length) {
            setCategories(data.categories);
          }
          if (typeof data.keywords === 'string') setKeywords(data.keywords);
          if (data.regionMode === 'both' || data.regionMode === 'india' || data.regionMode === 'gulf') {
            setRegionMode(data.regionMode);
          }
          if (typeof data.radiusMeters === 'number') setRadiusMeters(data.radiusMeters);
          if (typeof data.dwellMinutes === 'number') setDwellMinutes(data.dwellMinutes);
          if (typeof data.cooldownDays === 'number') setCooldownDays(data.cooldownDays);
        },
        (err) => {
          handleFirestoreError(err, OperationType.GET, `scanPreferences/${currentUser.uid}`);
        }
      );
    });

    return () => {
      unsubAuth();
      unsubAlerts?.();
      unsubMuted?.();
      unsubPrefs?.();
    };
  }, []);

  const mutedPlaceIdSet = useMemo(() => {
    const now = Date.now();
    return new Set(
      mutedPlaces
        .filter((m) => !m.mutedUntil || new Date(m.mutedUntil).getTime() > now)
        .map((m) => m.placeId)
    );
  }, [mutedPlaces]);

  const savedUrlsSet = useMemo(() => new Set(savedAlerts.map((a) => a.url)), [savedAlerts]);

  function flashToast(msg: string) {
    setStatusToast(msg);
    window.setTimeout(() => {
      setStatusToast((prev) => (prev === msg ? null : prev));
    }, 3500);
  }

  async function ensureSignedIn(): Promise<User | null> {
    if (auth.currentUser) return auth.currentUser;
    setAuthError(null);
    if (window.self !== window.top) {
      setShowBrowserSignInLink(true);
    }
    try {
      const signedIn = await signInWithGoogle();
      setShowBrowserSignInLink(false);
      return signedIn;
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      if (
        code === 'auth/popup-blocked' ||
        code === 'auth/popup-closed-by-user' ||
        code === 'auth/cancelled-popup-request' ||
        code === 'auth/unauthorized-domain'
      ) {
        setShowBrowserSignInLink(true);
      }
      setAuthError(
        err instanceof Error
          ? err.message
          : 'Google Sign-In could not complete. Open in a full browser window to sign in.'
      );
      return null;
    }
  }

  async function requestNotifications() {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setNotifPermission('unsupported');
      return;
    }
    const perm = await window.Notification.requestPermission();
    setNotifPermission(perm);
    if (perm === 'granted') {
      flashToast('Job alert notifications enabled for this browser.');
    }
  }

  function fireLocalNotification(place: NearbyPlace, scan: JobScanResult) {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (window.Notification.permission !== 'granted') return;
    const liveCount = scan.livePostings.length;
    if (liveCount === 0) return;
    const title = `${place.name} — ${liveCount} verified job opening${liveCount > 1 ? 's' : ''}`;
    const contactLine = [
      scan.contact.phone ? `Tel: ${scan.contact.phone}` : '',
      scan.contact.email ? `Email: ${scan.contact.email}` : '',
    ]
      .filter(Boolean)
      .join(' • ');
    const body = `${scan.livePostings[0].title}${contactLine ? `\n${contactLine}` : ''}`;
    new window.Notification(title, { body });
  }

  async function scanCoordinates(coords: { lat: number; lng: number }, force = false) {
    setErrorBanner(null);
    const payload = {
      latitude: coords.lat,
      longitude: coords.lng,
      radiusMeters,
      categories,
      keywords,
      regionMode,
      mutedPlaceIds: [...mutedPlaceIdSet],
    };
    const key = JSON.stringify(payload);
    if (!force && lastScanPayloadRef.current === key) {
      return;
    }
    lastScanPayloadRef.current = key;
    setScanningLocation(true);
    setCenter(coords);
    try {
      const resp = await fetch('/api/scan-location', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await resp.json().catch(() => null);
      if (!resp.ok) {
        setErrorBanner(data?.error || `Location scan failed (${resp.status}).`);
        return;
      }
      const foundPlaces: NearbyPlace[] = data.places || [];
      setPlaces(foundPlaces);
      setSelectedPlace(data.primaryPlace || foundPlaces[0] || null);
      setJobScan(data.jobs || null);
      if (data.primaryPlace && data.jobs) {
        fireLocalNotification(data.primaryPlace, data.jobs);
      } else if (foundPlaces.length === 0) {
        flashToast('No verified major establishments found within radius. Try increasing scan radius.');
      }
    } catch {
      setErrorBanner('Network error while scanning nearby establishments.');
    } finally {
      setScanningLocation(false);
    }
  }

  function scanMyLiveGps() {
    setErrorBanner(null);
    if (!navigator.geolocation) {
      setErrorBanner('Your browser does not support GPS location.');
      return;
    }
    setScanningLocation(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setUserPosition(coords);
        void scanCoordinates(coords, true);
      },
      (geoErr) => {
        setScanningLocation(false);
        setErrorBanner(
          geoErr.code === geoErr.PERMISSION_DENIED
            ? 'Location permission denied. Allow location access or tap any spot on the map to scan.'
            : 'Could not read your GPS position. Tap any spot on the map to scan.'
        );
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 15000 }
    );
  }

  async function scanJobsForPlace(place: NearbyPlace) {
    setSelectedPlace(place);
    setScanningJobs(true);
    setErrorBanner(null);
    try {
      const resp = await fetch('/api/jobs/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          placeName: place.name,
          category: place.category,
          city: place.city,
          countryCode: place.countryCode,
          keywords,
          regionMode,
          websiteUri: place.contact.websiteUri,
          phone: place.contact.phone,
        }),
      });
      const data = await resp.json().catch(() => null);
      if (!resp.ok) {
        setErrorBanner(data?.error || `Job scan failed (${resp.status}).`);
        return;
      }
      setJobScan(data);
    } catch {
      setErrorBanner('Network error while scanning job postings.');
    } finally {
      setScanningJobs(false);
    }
  }

  async function saveAlertToAccount(item: {
    title: string;
    source: string;
    url: string;
    matchType: 'live_posting' | 'portal_search';
    postedAt?: string;
  }) {
    if (!selectedPlace) return;
    const currentUser = await ensureSignedIn();
    if (!currentUser) return;

    const now = new Date().toISOString();
    const docPayload = {
      ownerId: currentUser.uid,
      placeId: selectedPlace.placeId.slice(0, 256),
      placeName: selectedPlace.name.slice(0, 200),
      category: selectedPlace.category.slice(0, 64),
      city: selectedPlace.city.slice(0, 120),
      title: item.title.slice(0, 240),
      source: item.source.slice(0, 100),
      url: item.url.slice(0, 1000),
      matchType: item.matchType,
      postedAt: (item.postedAt || '').slice(0, 64),
      contactPhone: (jobScan?.contact.phone || selectedPlace.contact.phone || '').slice(0, 64),
      contactEmail: (jobScan?.contact.email || '').slice(0, 160),
      websiteUri: (jobScan?.contact.careersUrl || selectedPlace.contact.websiteUri || '').slice(
        0,
        500
      ),
      status: 'saved' as AlertStatus,
      createdAt: now,
      updatedAt: now,
    };

    try {
      await addDoc(collection(db, 'jobAlerts'), docPayload);
      flashToast(`Saved alert for ${selectedPlace.name}`);
    } catch (err) {
      setErrorBanner('Could not save job alert.');
      handleFirestoreError(err, OperationType.CREATE, 'jobAlerts');
    }
  }

  async function updateAlertStatus(alertId: string, status: AlertStatus) {
    if (!auth.currentUser) return;
    try {
      await updateDoc(doc(db, 'jobAlerts', alertId), {
        status,
        updatedAt: new Date().toISOString(),
      });
      flashToast(`Marked as ${status}`);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `jobAlerts/${alertId}`);
    }
  }

  async function removeAlert(alertId: string) {
    if (!auth.currentUser) return;
    try {
      await deleteDoc(doc(db, 'jobAlerts', alertId));
      flashToast('Alert removed');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `jobAlerts/${alertId}`);
    }
  }

  async function muteCurrentPlace(place: NearbyPlace) {
    const currentUser = await ensureSignedIn();
    if (!currentUser || !place.placeId) return;
    const now = new Date();
    const until = new Date(now.getTime() + cooldownDays * 86400000).toISOString();
    const docId = `${currentUser.uid}_${place.placeId}`.slice(0, 240);
    const existing = mutedPlaces.find((m) => m.id === docId);
    try {
      if (existing) {
        await updateDoc(doc(db, 'mutedPlaces', docId), {
          label: place.name.slice(0, 200),
          mutedUntil: until,
        });
      } else {
        await setDoc(doc(db, 'mutedPlaces', docId), {
          ownerId: currentUser.uid,
          placeId: place.placeId.slice(0, 256),
          label: place.name.slice(0, 200),
          mutedUntil: until,
          createdAt: now.toISOString(),
        });
      }
      flashToast(`Muted ${place.name} for ${cooldownDays} days`);
    } catch (err) {
      handleFirestoreError(err, existing ? OperationType.UPDATE : OperationType.CREATE, `mutedPlaces/${docId}`);
    }
  }

  async function unmutePlace(muteId: string) {
    if (!auth.currentUser) return;
    try {
      await deleteDoc(doc(db, 'mutedPlaces', muteId));
      flashToast('Place unmuted');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `mutedPlaces/${muteId}`);
    }
  }

  async function savePreferences(e: React.FormEvent) {
    e.preventDefault();
    const currentUser = await ensureSignedIn();
    if (!currentUser) return;
    const cleanCategories = categories.length ? categories : [...ALL_CATEGORIES];
    const payload: ScanPreferences = {
      ownerId: currentUser.uid,
      categories: cleanCategories,
      keywords: keywords.trim().slice(0, 200),
      regionMode,
      radiusMeters: Math.min(Math.max(Number(radiusMeters) || 300, 50), 2000),
      dwellMinutes: Math.min(Math.max(Number(dwellMinutes) || 2, 1), 30),
      cooldownDays: Math.min(Math.max(Number(cooldownDays) || 7, 1), 30),
      updatedAt: new Date().toISOString(),
    };
    try {
      await setDoc(doc(db, 'scanPreferences', currentUser.uid), payload);
      flashToast('Scan preferences saved');
    } catch (err) {
      setErrorBanner('Could not save preferences.');
      handleFirestoreError(err, OperationType.WRITE, `scanPreferences/${currentUser.uid}`);
    }
  }

  function toggleCategory(cat: string) {
    setCategories((prev) =>
      prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat]
    );
  }

  const filteredAlerts = useMemo(() => {
    const cutoff = Date.now() - 30 * 86400000;
    return savedAlerts.filter((a) => {
      const createdMs = new Date(a.createdAt).getTime();
      if (!Number.isNaN(createdMs) && createdMs < cutoff) return false;
      if (alertFilter === 'all') return true;
      return a.status === alertFilter;
    });
  }, [savedAlerts, alertFilter]);

  return (
    <div className="app-container">
      <header className="topbar">
        <div className="brand">
          <div className="brand-icon">
            <Radar size={20} />
          </div>
          <div>
            <h1>PlaceJobs Alert</h1>
            <p className="subtitle">Live location job scanner for malls, hospitals &amp; govt offices</p>
          </div>
        </div>
        <div className="topbar-actions">
          {notifPermission !== 'granted' && notifPermission !== 'unsupported' && (
            <button className="btn btn-secondary" onClick={requestNotifications}>
              <Bell size={16} /> Enable Alerts
            </button>
          )}
          {user ? (
            <div className="user-pill">
              <span>{user.displayName || user.email}</span>
              <button className="icon-btn" onClick={() => void signOutUser()} title="Sign out">
                <LogOut size={15} />
              </button>
            </div>
          ) : (
            <button className="btn btn-primary" onClick={() => void ensureSignedIn()}>
              <LogIn size={16} /> Sign in with Google
            </button>
          )}
        </div>
      </header>

      {authError && (
        <div className="alert-banner" role="alert">
          <span>{authError}</span>
          {showBrowserSignInLink && (
            <a
              href={getStandaloneBrowserUrl()}
              target="_blank"
              rel="noopener noreferrer"
              className="alert-link"
            >
              Open in Browser to Sign In
            </a>
          )}
        </div>
      )}

      {errorBanner && (
        <div className="alert-banner" role="alert">
          <span>{errorBanner}</span>
          <button className="icon-btn" onClick={() => setErrorBanner(null)}>
            ✕
          </button>
        </div>
      )}

      {statusToast && <div className="toast-banner">{statusToast}</div>}

      <nav className="tabs">
        <button className={tab === 'radar' ? 'tab active' : 'tab'} onClick={() => setTab('radar')}>
          <MapPin size={16} /> Live Radar
        </button>
        <button className={tab === 'alerts' ? 'tab active' : 'tab'} onClick={() => setTab('alerts')}>
          <Briefcase size={16} /> Saved Alerts ({filteredAlerts.length})
        </button>
        <button
          className={tab === 'settings' ? 'tab active' : 'tab'}
          onClick={() => setTab('settings')}
        >
          <Settings size={16} /> Filters &amp; Cooldown
        </button>
        <button
          className={tab === 'android' ? 'tab active' : 'tab'}
          onClick={() => setTab('android')}
        >
          <Smartphone size={16} /> Android App
        </button>
      </nav>

      {tab === 'radar' && (
        <main className="radar-layout">
          <section className="card map-card">
            <div className="card-header">
              <div>
                <h2>Live Place Scanner</h2>
                <p className="muted">
                  Use your live GPS or tap anywhere on the map to scan establishments within{' '}
                  <strong>{radiusMeters} m</strong>.
                </p>
              </div>
              <button
                className="btn btn-emerald"
                onClick={scanMyLiveGps}
                disabled={scanningLocation}
              >
                {scanningLocation ? (
                  <>
                    <RefreshCw size={16} className="spin" /> Scanning...
                  </>
                ) : (
                  <>
                    <Navigation size={16} /> Scan My Live Location
                  </>
                )}
              </button>
            </div>

            <div className="quick-filters">
              <input
                type="text"
                value={keywords}
                onChange={(e) => setKeywords(e.target.value)}
                placeholder="Optional role keywords (e.g. nurse, sales, clerk, physiotherapist) — blank = all roles"
              />
              <select
                value={regionMode}
                onChange={(e) => setRegionMode(e.target.value as RegionMode)}
                aria-label="Job portal region"
              >
                <option value="both">Auto by Location (India / Gulf)</option>
                <option value="india">India Portals Only</option>
                <option value="gulf">Gulf / Oman Portals Only</option>
              </select>
            </div>

            <LiveMap
              center={center}
              userPosition={userPosition}
              places={places}
              selectedPlaceId={selectedPlace?.placeId || null}
              onSelectPlace={(p) => void scanJobsForPlace(p)}
              onMapPick={(coords) => void scanCoordinates(coords, true)}
            />

            {places.length > 0 && (
              <div className="nearby-strip">
                <h3>Verified Nearby Establishments ({places.length})</h3>
                <div className="place-chips">
                  {places.map((p) => (
                    <button
                      key={p.placeId}
                      className={
                        selectedPlace?.placeId === p.placeId ? 'place-chip active' : 'place-chip'
                      }
                      onClick={() => void scanJobsForPlace(p)}
                    >
                      <Building2 size={14} />
                      <span>{p.name}</span>
                      <small>
                        {p.category}
                        {p.distanceMeters != null ? ` · ${p.distanceMeters}m` : ''}
                      </small>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>

          <section className="card details-card">
            {!selectedPlace ? (
              <div className="empty-state">
                <Radar size={36} />
                <h3>Ready to scan your surroundings</h3>
                <p>
                  Tap <strong>Scan My Live Location</strong> (or click any mall, hospital, or
                  government office on the map) to pull official contact details and verified job
                  postings from the last 30 days.
                </p>
              </div>
            ) : (
              <>
                <div className="place-header">
                  <div>
                    <span className="badge">{selectedPlace.category}</span>
                    <h2>{selectedPlace.name}</h2>
                    <p className="muted">{selectedPlace.formattedAddress}</p>
                  </div>
                  <div className="place-header-actions">
                    <button
                      className="btn btn-secondary"
                      onClick={() => void scanJobsForPlace(selectedPlace)}
                      disabled={scanningJobs}
                    >
                      <RefreshCw size={15} className={scanningJobs ? 'spin' : ''} /> Rescan
                    </button>
                    <button
                      className="btn btn-secondary"
                      onClick={() => void muteCurrentPlace(selectedPlace)}
                    >
                      <BellOff size={15} /> Mute
                    </button>
                  </div>
                </div>

                <div className="contact-grid">
                  {selectedPlace.contact.phone && (
                    <a
                      className="contact-pill"
                      href={`tel:${selectedPlace.contact.phone.replace(/\s+/g, '')}`}
                    >
                      <Phone size={15} /> {selectedPlace.contact.phone}
                    </a>
                  )}
                  {jobScan?.contact.email && (
                    <a className="contact-pill" href={`mailto:${jobScan.contact.email}`}>
                      <Mail size={15} /> {jobScan.contact.email}
                    </a>
                  )}
                  {(jobScan?.contact.careersUrl || selectedPlace.contact.websiteUri) && (
                    <a
                      className="contact-pill"
                      href={jobScan?.contact.careersUrl || selectedPlace.contact.websiteUri}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <Globe size={15} />{' '}
                      {jobScan?.contact.careersUrl ? 'Official Careers Page' : 'Official Website'}
                    </a>
                  )}
                  {selectedPlace.contact.googleMapsUri && (
                    <a
                      className="contact-pill"
                      href={selectedPlace.contact.googleMapsUri}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <MapPin size={15} /> Open in Google Maps
                    </a>
                  )}
                </div>

                {scanningJobs ? (
                  <div className="empty-state">
                    <RefreshCw size={24} className="spin" />
                    <p>Checking official careers page &amp; verified 30-day job openings...</p>
                  </div>
                ) : jobScan ? (
                  <div className="results-stack">
                    {jobScan.livePostings.length > 0 ? (
                      <div className="result-group">
                        <h3>
                          <CheckCircle2 size={16} /> Verified Live Job Postings (Last 30 Days)
                        </h3>
                        {jobScan.livePostings.map((job) => (
                          <article key={job.url} className="job-item live">
                            <div className="job-main">
                              <span className="source-tag live-tag">{job.source}</span>
                              <h4>{job.title}</h4>
                              {job.snippet && <p className="muted">{job.snippet}</p>}
                              <small className="muted">
                                Posted {new Date(job.postedAt).toLocaleDateString()}
                              </small>
                            </div>
                            <div className="job-actions">
                              <a
                                className="btn btn-emerald"
                                href={job.url}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                Apply <ExternalLink size={14} />
                              </a>
                              <button
                                className="btn btn-secondary"
                                disabled={savedUrlsSet.has(job.url)}
                                onClick={() => void saveAlertToAccount(job)}
                              >
                                <Bookmark size={14} />{' '}
                                {savedUrlsSet.has(job.url) ? 'Saved' : 'Save'}
                              </button>
                            </div>
                          </article>
                        ))}
                      </div>
                    ) : (
                      <div className="no-live-box">
                        <h3>No verified live job postings found automatically</h3>
                        <p className="muted">
                          We checked this establishment&apos;s official website for structured job
                          postings from the last 30 days and found none listed directly. Use the
                          official contact buttons above to reach HR, or check exact-match portal
                          searches below.
                        </p>
                      </div>
                    )}

                    <details className="manual-search-details">
                      <summary>
                        Check job portals manually ({jobScan.portalLinks.length} exact-match 30-day
                        links)
                      </summary>
                      <p className="muted small-note">
                        Queries quote &quot;{selectedPlace.name}&quot; directly and filter to the
                        last 30 days. Always verify employer details and never pay a recruiter fee.
                      </p>
                      {jobScan.portalLinks.map((link) => (
                        <article key={link.url} className="job-item">
                          <div className="job-main">
                            <span className="source-tag">{link.source}</span>
                            <h4>{link.title}</h4>
                          </div>
                          <div className="job-actions">
                            <a
                              className="btn btn-primary"
                              href={link.url}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              Search <ExternalLink size={14} />
                            </a>
                            <button
                              className="btn btn-secondary"
                              disabled={savedUrlsSet.has(link.url)}
                              onClick={() => void saveAlertToAccount(link)}
                            >
                              <Bookmark size={14} />{' '}
                              {savedUrlsSet.has(link.url) ? 'Saved' : 'Save'}
                            </button>
                          </div>
                        </article>
                      ))}
                    </details>
                  </div>
                ) : null}
              </>
            )}
          </section>
        </main>
      )}

      {tab === 'alerts' && (
        <main className="card">
          <div className="card-header">
            <div>
              <h2>Saved Job Alerts (Last 30 Days)</h2>
              <p className="muted">Track jobs you saved or applied to from visited places.</p>
            </div>
            <div className="filter-pills">
              {(['all', 'new', 'saved', 'applied', 'dismissed'] as const).map((s) => (
                <button
                  key={s}
                  className={alertFilter === s ? 'pill active' : 'pill'}
                  onClick={() => setAlertFilter(s)}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>

          {!user ? (
            <div className="empty-state">
              <LogIn size={32} />
              <h3>Sign in to sync your saved job alerts</h3>
              <button className="btn btn-primary" onClick={() => void ensureSignedIn()}>
                Sign in with Google
              </button>
            </div>
          ) : filteredAlerts.length === 0 ? (
            <div className="empty-state">
              <Briefcase size={32} />
              <h3>No alerts in this view</h3>
              <p>Scan a place in Live Radar and click Save on any job posting.</p>
            </div>
          ) : (
            <div className="results-stack">
              {filteredAlerts.map((a) => (
                <article key={a.id} className="job-item">
                  <div className="job-main">
                    <div className="meta-row">
                      <span className="badge">{a.category}</span>
                      <span className="source-tag">{a.source}</span>
                      <span className={`status-tag status-${a.status}`}>{a.status}</span>
                    </div>
                    <h4>{a.title}</h4>
                    <p className="muted">
                      {a.placeName} {a.city ? `• ${a.city}` : ''}
                    </p>
                    <div className="contact-inline">
                      {a.contactPhone && (
                        <a href={`tel:${a.contactPhone.replace(/\s+/g, '')}`}>
                          <Phone size={13} /> {a.contactPhone}
                        </a>
                      )}
                      {a.contactEmail && (
                        <a href={`mailto:${a.contactEmail}`}>
                          <Mail size={13} /> {a.contactEmail}
                        </a>
                      )}
                    </div>
                  </div>
                  <div className="job-actions">
                    <a
                      className="btn btn-primary"
                      href={a.url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Open <ExternalLink size={14} />
                    </a>
                    <select
                      value={a.status}
                      aria-label="Alert status"
                      onChange={(e) => void updateAlertStatus(a.id, e.target.value as AlertStatus)}
                    >
                      <option value="new">New</option>
                      <option value="saved">Saved</option>
                      <option value="applied">Applied</option>
                      <option value="dismissed">Dismissed</option>
                    </select>
                    <button
                      className="icon-btn danger"
                      onClick={() => void removeAlert(a.id)}
                      title="Delete alert"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </main>
      )}

      {tab === 'settings' && (
        <main className="card">
          <h2>Pass-By Scan Filters &amp; Cooldown</h2>
          <form className="settings-form" onSubmit={savePreferences}>
            <div>
              <label className="field-label">Enabled Establishment Categories</label>
              <div className="category-grid">
                {ALL_CATEGORIES.map((cat) => (
                  <label key={cat} className="checkbox-pill">
                    <input
                      type="checkbox"
                      checked={categories.includes(cat)}
                      onChange={() => toggleCategory(cat)}
                    />
                    <span>{cat}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="form-row">
              <label>
                <span className="field-label">Keywords (blank = all job types)</span>
                <input
                  type="text"
                  value={keywords}
                  onChange={(e) => setKeywords(e.target.value)}
                  placeholder="e.g. physiotherapist, clerk, manager"
                />
              </label>
              <label>
                <span className="field-label">Portal Region</span>
                <select
                  value={regionMode}
                  onChange={(e) => setRegionMode(e.target.value as RegionMode)}
                >
                  <option value="both">India + Gulf Portals</option>
                  <option value="india">India Only</option>
                  <option value="gulf">Gulf / Oman Only</option>
                </select>
              </label>
            </div>

            <div className="form-row three-col">
              <label>
                <span className="field-label">Scan Radius (meters)</span>
                <input
                  type="number"
                  min={50}
                  max={2000}
                  value={radiusMeters}
                  onChange={(e) => setRadiusMeters(Number(e.target.value))}
                />
              </label>
              <label>
                <span className="field-label">Dwell Time (minutes)</span>
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={dwellMinutes}
                  onChange={(e) => setDwellMinutes(Number(e.target.value))}
                />
              </label>
              <label>
                <span className="field-label">Cooldown per Place (days)</span>
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={cooldownDays}
                  onChange={(e) => setCooldownDays(Number(e.target.value))}
                />
              </label>
            </div>

            <button className="btn btn-emerald" type="submit">
              <ShieldCheck size={16} /> Save Preferences
            </button>
          </form>

          {mutedPlaces.length > 0 && (
            <div className="muted-section">
              <h3>Muted Places ({mutedPlaces.length})</h3>
              {mutedPlaces.map((m) => (
                <div key={m.id} className="muted-row">
                  <div>
                    <strong>{m.label}</strong>
                    <small className="muted">
                      {' '}
                      Muted until {new Date(m.mutedUntil).toLocaleDateString()}
                    </small>
                  </div>
                  <button className="btn btn-secondary" onClick={() => void unmutePlace(m.id)}>
                    Unmute
                  </button>
                </div>
              ))}
            </div>
          )}
        </main>
      )}

      {tab === 'android' && (
        <main className="card">
          <h2>Android Automatic Pass-By App</h2>
          <p className="muted">
            For silent background scanning while your phone is locked in a mall, hospital, or
            government office, install the native Android APK from the repository&apos;s{' '}
            <code>android/</code> module.
          </p>
          <div className="checklist-box">
            <h3>Phone Setup Checklist (Xiaomi / HyperOS &amp; Android)</h3>
            <ol>
              <li>
                <strong>Notifications:</strong> Allow high-priority job alert notifications.
              </li>
              <li>
                <strong>Location Permission:</strong> Grant <em>While using the app</em>, then
                upgrade to <strong>Allow all the time</strong> for background pass-by detection.
              </li>
              <li>
                <strong>Battery &amp; Autostart:</strong> Set Battery to <em>No restrictions</em>{' '}
                and turn <strong>Autostart ON</strong> so background dwell checks stay active.
              </li>
              <li>
                <strong>Live Server URL:</strong> Pre-configured to this live HTTPS endpoint (also
                editable inside Android Settings).
              </li>
            </ol>
          </div>
        </main>
      )}
    </div>
  );
}
