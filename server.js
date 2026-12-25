import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { initializeApp as initAdminApp, getApps } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { getFirestore as getAdminFirestore } from 'firebase-admin/firestore';
import {
  CATEGORY_TO_PLACE_TYPES,
  PLACE_CATEGORIES,
  discoverJobsForPlace,
  extractCityAndCountry,
  haversineMeters,
  inferCategoryFromPlaceTypes,
  isQualityEstablishment,
} from './jobDiscovery.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
try {
  process.loadEnvFile?.(path.join(__dirname, '.env'));
} catch (err) {
  if (err?.code !== 'ENOENT') throw err;
}

let firebaseConfig = {};
try {
  firebaseConfig = JSON.parse(
    fs.readFileSync(path.join(__dirname, 'firebase-applet-config.json'), 'utf8')
  );
} catch {
  firebaseConfig = {};
}

let adminAuth = null;
let adminDb = null;
function initFirebaseAdmin() {
  if (adminAuth && adminDb) return { adminAuth, adminDb };
  try {
    const app =
      getApps().length > 0
        ? getApps()[0]
        : initAdminApp({
            projectId: process.env.GOOGLE_CLOUD_PROJECT || firebaseConfig.projectId,
          });
    adminAuth = getAdminAuth(app);
    adminDb = firebaseConfig.firestoreDatabaseId
      ? getAdminFirestore(app, firebaseConfig.firestoreDatabaseId)
      : getAdminFirestore(app);
  } catch {
    adminAuth = null;
    adminDb = null;
  }
  return { adminAuth, adminDb };
}

const PLACE_ID_RE = /^[A-Za-z0-9_-]{1,256}$/;
const NEARBY_FIELD_MASK = [
  'places.id',
  'places.displayName',
  'places.formattedAddress',
  'places.shortFormattedAddress',
  'places.addressComponents',
  'places.location',
  'places.primaryType',
  'places.primaryTypeDisplayName',
  'places.types',
  'places.internationalPhoneNumber',
  'places.nationalPhoneNumber',
  'places.websiteUri',
  'places.googleMapsUri',
  'places.businessStatus',
  'places.userRatingCount',
  'places.rating',
].join(',');

const DETAILS_FIELD_MASK = [
  'id',
  'displayName',
  'formattedAddress',
  'shortFormattedAddress',
  'addressComponents',
  'location',
  'primaryType',
  'primaryTypeDisplayName',
  'types',
  'internationalPhoneNumber',
  'nationalPhoneNumber',
  'websiteUri',
  'googleMapsUri',
  'businessStatus',
  'userRatingCount',
  'rating',
].join(',');

function toLatLng(input) {
  const latitude = Number(input?.latitude ?? input?.lat);
  const longitude = Number(input?.longitude ?? input?.lng);
  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    Math.abs(latitude) > 90 ||
    Math.abs(longitude) > 180
  ) {
    return null;
  }
  return { latitude, longitude };
}

function normalizePlace(place, origin = null) {
  const name = place?.displayName?.text || 'Unnamed Place';
  const formattedAddress = place?.formattedAddress || place?.shortFormattedAddress || '';
  const { city, sublocality, countryCode } = extractCityAndCountry(
    place?.addressComponents,
    formattedAddress
  );
  const lat = place?.location?.latitude;
  const lng = place?.location?.longitude;
  const distanceMeters =
    origin && Number.isFinite(lat) && Number.isFinite(lng)
      ? haversineMeters(origin.latitude, origin.longitude, lat, lng)
      : null;
  return {
    placeId: place?.id || '',
    name,
    category: inferCategoryFromPlaceTypes(place?.types, place?.primaryType, name),
    primaryTypeLabel: place?.primaryTypeDisplayName?.text || place?.primaryType || '',
    formattedAddress,
    city,
    sublocality,
    countryCode,
    position: Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null,
    distanceMeters,
    userRatingCount: Number(place?.userRatingCount || 0),
    rating: typeof place?.rating === 'number' ? place.rating : null,
    businessStatus: place?.businessStatus || 'OPERATIONAL',
    contact: {
      phone: place?.internationalPhoneNumber || place?.nationalPhoneNumber || '',
      nationalPhone: place?.nationalPhoneNumber || '',
      websiteUri: place?.websiteUri || '',
      googleMapsUri: place?.googleMapsUri || '',
    },
  };
}

function rankVerifiedPlaces(places) {
  return [...places].sort((a, b) => {
    const score = (p) => {
      let s = 0;
      if (p.contact?.websiteUri) s += 40;
      if (p.contact?.phone) s += 15;
      s += Math.min(Number(p.userRatingCount || 0), 500) / 25;
      if (p.distanceMeters != null) s -= p.distanceMeters / 100;
      return s;
    };
    return score(b) - score(a);
  });
}

async function callPlacesApi({ url, fieldMask, body }) {
  const apiKey = process.env.GOOGLE_MAPS_API_KEY;
  if (!apiKey) {
    return {
      ok: false,
      status: 500,
      error: 'Missing GOOGLE_MAPS_API_KEY on server. Configure a Google Maps Platform Server Key.',
    };
  }
  try {
    const resp = await fetch(url, {
      method: body ? 'POST' : 'GET',
      headers: {
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': fieldMask,
        'X-Goog-Maps-Solution-ID': 'gmp_git_agentskills_v1',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      return {
        ok: false,
        status: resp.status,
        error: data?.error?.message || `Google Places API error (${resp.status}).`,
      };
    }
    return { ok: true, status: 200, data };
  } catch {
    return { ok: false, status: 502, error: 'Failed to reach Google Places API.' };
  }
}

function buildPrimaryTypes(categories) {
  const selected =
    Array.isArray(categories) && categories.length
      ? categories.filter((c) => Object.hasOwn(CATEGORY_TO_PLACE_TYPES, c))
      : PLACE_CATEGORIES;
  const types = new Set();
  for (const cat of selected) {
    for (const t of CATEGORY_TO_PLACE_TYPES[cat] || []) {
      types.add(t);
    }
  }
  return [...types].slice(0, 50);
}

export function createApp() {
  const app = express();
  app.use(express.json({ limit: '25kb' }));

  app.get('/api/health', (_req, res) => {
    const liveJobApis = ['official_website_jsonld'];
    if (process.env.SERPAPI_API_KEY) liveJobApis.push('serpapi_google_jobs');
    if (process.env.RAPIDAPI_KEY) liveJobApis.push('jsearch_rapidapi');
    res.json({
      ok: true,
      mapsConfigured: Boolean(process.env.GOOGLE_MAPS_API_KEY),
      liveJobApis,
      categories: PLACE_CATEGORIES,
    });
  });

  app.post('/api/places/nearby', async (req, res) => {
    const center = toLatLng(req.body);
    if (!center) {
      return res.status(400).json({ error: 'Valid latitude and longitude are required.' });
    }
    const radius = Math.min(Math.max(Number(req.body?.radiusMeters) || 500, 50), 5000);
    const maxResultCount = Math.min(Math.max(Number(req.body?.maxResultCount) || 15, 1), 20);
    const includedPrimaryTypes = buildPrimaryTypes(req.body?.categories);

    const result = await callPlacesApi({
      url: 'https://places.googleapis.com/v1/places:searchNearby',
      fieldMask: NEARBY_FIELD_MASK,
      body: {
        includedPrimaryTypes,
        maxResultCount,
        rankPreference: 'POPULARITY',
        locationRestriction: {
          circle: {
            center,
            radius,
          },
        },
      },
    });

    if (!result.ok) {
      return res.status(result.status).json({ error: result.error });
    }

    const places = rankVerifiedPlaces(
      (result.data?.places || [])
        .map((p) => normalizePlace(p, center))
        .filter((p) => isQualityEstablishment(p))
    );

    return res.json({ places, center, radiusMeters: radius });
  });

  app.get('/api/places/:placeId', async (req, res) => {
    const placeId = String(req.params.placeId || '').replace(/^places\//, '');
    if (!PLACE_ID_RE.test(placeId)) {
      return res.status(400).json({ error: 'Invalid placeId.' });
    }
    const result = await callPlacesApi({
      url: `https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`,
      fieldMask: DETAILS_FIELD_MASK,
    });
    if (!result.ok) {
      return res.status(result.status).json({ error: result.error });
    }
    return res.json({ place: normalizePlace(result.data) });
  });

  app.post('/api/jobs/scan', async (req, res) => {
    const placeName = typeof req.body?.placeName === 'string' ? req.body.placeName.trim() : '';
    if (!placeName || placeName.length > 200) {
      return res.status(400).json({ error: 'placeName (1-200 chars) is required.' });
    }
    const category = typeof req.body?.category === 'string' ? req.body.category.trim().slice(0, 64) : 'Other';
    const city = typeof req.body?.city === 'string' ? req.body.city.trim().slice(0, 120) : '';
    const countryCode = typeof req.body?.countryCode === 'string' ? req.body.countryCode.trim().slice(0, 4) : '';
    const keywords = typeof req.body?.keywords === 'string' ? req.body.keywords.trim().slice(0, 200) : '';
    const regionMode = ['both', 'india', 'gulf'].includes(req.body?.regionMode) ? req.body.regionMode : 'both';
    const websiteUri = typeof req.body?.websiteUri === 'string' ? req.body.websiteUri.trim().slice(0, 500) : '';
    const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim().slice(0, 64) : '';

    const scan = await discoverJobsForPlace({
      placeName,
      category,
      city,
      countryCode,
      keywords,
      regionMode,
      websiteUri,
      phone,
    });

    return res.json({
      placeName,
      category,
      city,
      ...scan,
    });
  });

  app.post('/api/scan-location', async (req, res) => {
    const center = toLatLng(req.body);
    if (!center) {
      return res.status(400).json({ error: 'Valid latitude and longitude are required.' });
    }
    const radius = Math.min(Math.max(Number(req.body?.radiusMeters) || 500, 50), 5000);
    const keywords = typeof req.body?.keywords === 'string' ? req.body.keywords.trim().slice(0, 200) : '';
    const regionMode = ['both', 'india', 'gulf'].includes(req.body?.regionMode) ? req.body.regionMode : 'both';
    const muted = new Set(
      Array.isArray(req.body?.mutedPlaceIds)
        ? req.body.mutedPlaceIds.filter((id) => typeof id === 'string').slice(0, 200)
        : []
    );

    const nearby = await callPlacesApi({
      url: 'https://places.googleapis.com/v1/places:searchNearby',
      fieldMask: NEARBY_FIELD_MASK,
      body: {
        includedPrimaryTypes: buildPrimaryTypes(req.body?.categories),
        maxResultCount: 20,
        rankPreference: 'POPULARITY',
        locationRestriction: {
          circle: { center, radius },
        },
      },
    });

    if (!nearby.ok) {
      return res.status(nearby.status).json({ error: nearby.error });
    }

    const places = rankVerifiedPlaces(
      (nearby.data?.places || [])
        .map((p) => normalizePlace(p, center))
        .filter((p) => isQualityEstablishment(p))
        .filter((p) => !muted.has(p.placeId))
    ).slice(0, 12);

    const primaryPlace = places[0] || null;
    let jobs = null;
    if (primaryPlace) {
      jobs = await discoverJobsForPlace({
        placeName: primaryPlace.name,
        category: primaryPlace.category,
        city: primaryPlace.city,
        countryCode: primaryPlace.countryCode,
        keywords,
        regionMode,
        websiteUri: primaryPlace.contact.websiteUri,
        phone: primaryPlace.contact.phone,
      });
    }

    return res.json({
      center,
      radiusMeters: radius,
      places,
      primaryPlace,
      jobs,
      scannedAt: new Date().toISOString(),
    });
  });

  app.post('/api/alerts/sync', async (req, res) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) {
      return res.status(401).json({ error: 'Authorization Bearer ID token required.' });
    }
    const { adminAuth: aAuth, adminDb: aDb } = initFirebaseAdmin();
    if (!aAuth || !aDb) {
      return res.status(503).json({ error: 'Server auth/database not initialized.' });
    }
    let decoded;
    try {
      decoded = await aAuth.verifyIdToken(token);
    } catch {
      return res.status(401).json({ error: 'Invalid or expired Firebase ID token.' });
    }

    const item = req.body || {};
    const url = typeof item.url === 'string' ? item.url.trim() : '';
    const title = typeof item.title === 'string' ? item.title.trim().slice(0, 240) : '';
    const placeName = typeof item.placeName === 'string' ? item.placeName.trim().slice(0, 200) : '';
    if (!url.startsWith('https://') || !title || !placeName) {
      return res.status(400).json({ error: 'Valid https url, title, and placeName are required.' });
    }

    const now = new Date().toISOString();
    const docData = {
      ownerId: decoded.uid,
      placeId: typeof item.placeId === 'string' ? item.placeId.slice(0, 256) : '',
      placeName,
      category: typeof item.category === 'string' ? item.category.slice(0, 64) : 'Other',
      city: typeof item.city === 'string' ? item.city.slice(0, 120) : '',
      title,
      source: typeof item.source === 'string' ? item.source.slice(0, 100) : 'Job Portal',
      url: url.slice(0, 1000),
      matchType: item.matchType === 'live_posting' ? 'live_posting' : 'portal_search',
      postedAt: typeof item.postedAt === 'string' ? item.postedAt.slice(0, 64) : '',
      contactPhone: typeof item.contactPhone === 'string' ? item.contactPhone.slice(0, 64) : '',
      contactEmail: typeof item.contactEmail === 'string' ? item.contactEmail.slice(0, 160) : '',
      websiteUri: typeof item.websiteUri === 'string' ? item.websiteUri.slice(0, 500) : '',
      status: ['new', 'saved', 'applied', 'dismissed'].includes(item.status) ? item.status : 'new',
      createdAt: now,
      updatedAt: now,
    };

    const ref = await aDb.collection('jobAlerts').add(docData);
    return res.status(201).json({ id: ref.id, ...docData });
  });

  const distDir = path.join(__dirname, 'dist');
  app.use(express.static(distDir));
  app.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/api/')) return next();
    return res.sendFile(path.join(distDir, 'index.html'), (err) => err && next());
  });

  return app;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const app = createApp();
  const portArg = process.argv.find((a) => a.startsWith('--port='))?.split('=')[1];
  const port = Number(process.env.PORT || portArg) || 8080;
  const host = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';
  app.listen(port, host, () => {
    console.log(`PlaceJobs Alert server listening on http://localhost:${port}`);
  });
}
