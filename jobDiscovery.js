import dns from 'node:dns/promises';
import net from 'node:net';

export const MAX_POSTING_AGE_DAYS = 30;

export const PLACE_CATEGORIES = [
  'Mall',
  'Hospital',
  'Government office',
  'Rehab centre',
  'Corporate office',
  'Coffee shop',
  'Hotel',
  'School/University',
  'Clinic',
];

// Strict verified Google Places API (New) Table A PRIMARY types per user category.
// Using includedPrimaryTypes + POPULARITY avoids random shops/spam pins tagged with secondary types.
export const CATEGORY_TO_PLACE_TYPES = {
  Mall: ['shopping_mall'],
  Hospital: ['hospital', 'general_hospital', 'medical_center'],
  'Government office': ['government_office', 'city_hall', 'courthouse', 'embassy', 'post_office'],
  'Rehab centre': ['physiotherapist', 'wellness_center'],
  'Corporate office': ['corporate_office', 'business_center', 'bank'],
  'Coffee shop': ['coffee_shop', 'cafe'],
  Hotel: ['hotel', 'resort_hotel'],
  'School/University': ['university', 'school', 'educational_institution', 'research_institute'],
  Clinic: ['medical_clinic', 'dental_clinic'],
};

const GULF_COUNTRIES = new Set(['OM', 'AE', 'SA', 'QA', 'KW', 'BH']);

const GENERIC_JUNK_NAMES = new Set([
  'hr',
  'office',
  'mall',
  'hospital',
  'clinic',
  'hotel',
  'cafe',
  'shop',
  'store',
  'gate',
  'entry gate',
  'exit gate',
  'parking',
  'atm',
  'building',
  'tower',
  'complex',
  'center',
  'centre',
  'highway',
  'road',
  'street',
  'school',
  'college',
]);

const GENERIC_EMPLOYER_STOPWORDS = new Set([
  'the', 'and', 'for', 'of', 'in', 'at', 'to', 'ltd', 'limited', 'pvt', 'private',
  'inc', 'llc', 'co', 'corp', 'corporation', 'group', 'india', 'oman', 'uae',
  'hospital', 'mall', 'hotel', 'clinic', 'office', 'centre', 'center', 'school',
  'college', 'university', 'government', 'govt', 'department', 'ministry', 'coffee',
  'shop', 'cafe', 'rehab', 'medical', 'health', 'healthcare', 'services', 'solutions',
]);

export function inferCategoryFromPlaceTypes(types = [], primaryType = '', placeName = '') {
  const loweredName = String(placeName || '').toLowerCase();
  if (/rehab|physio|therapy/.test(loweredName)) return 'Rehab centre';
  const all = [primaryType, ...(Array.isArray(types) ? types : [])].filter(Boolean);
  for (const [category, placeTypes] of Object.entries(CATEGORY_TO_PLACE_TYPES)) {
    if (all.some((t) => placeTypes.includes(t))) {
      return category;
    }
  }
  if (all.includes('local_government_office')) return 'Government office';
  if (all.includes('department_store')) return 'Mall';
  return 'Other';
}

export function extractCityAndCountry(addressComponents = [], formattedAddress = '') {
  let city = '';
  let sublocality = '';
  let countryCode = '';
  if (Array.isArray(addressComponents)) {
    for (const comp of addressComponents) {
      const types = comp?.types || [];
      if (!city && (types.includes('locality') || types.includes('administrative_area_level_2'))) {
        city = comp.longText || comp.shortText || '';
      }
      if (!sublocality && (types.includes('sublocality') || types.includes('sublocality_level_1'))) {
        sublocality = comp.longText || comp.shortText || '';
      }
      if (!countryCode && types.includes('country')) {
        countryCode = (comp.shortText || '').toUpperCase();
      }
    }
  }
  if (!city && formattedAddress) {
    const parts = formattedAddress.split(',').map((s) => s.trim()).filter(Boolean);
    city = parts.length >= 2 ? parts[parts.length - 2].replace(/\d+/g, '').trim() : parts[0] || '';
  }
  return { city: city || '', sublocality, countryCode };
}

/**
 * Filter out unverified user-submitted Google Maps spam pins, neighborhood names,
 * and closed places. Keeps real establishments with reviews, official websites, or
 * verified contact details.
 */
export function isQualityEstablishment(place) {
  if (!place || typeof place !== 'object') return false;
  if (place.businessStatus === 'CLOSED_PERMANENTLY' || place.businessStatus === 'CLOSED_TEMPORARILY') {
    return false;
  }

  const rawName = String(place.name || '').trim();
  const normalized = rawName.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  if (normalized.length < 3) return false;
  if (GENERIC_JUNK_NAMES.has(normalized)) return false;

  // Reject pins whose name is just a city or neighborhood name (e.g. "Andheri West")
  const cityLow = String(place.city || '').toLowerCase().trim();
  const subLow = String(place.sublocality || '').toLowerCase().trim();
  if ((cityLow && normalized === cityLow) || (subLow && normalized === subLow)) {
    return false;
  }
  if (/\b(entry gate|exit gate|bus stop|auto stand|taxi stand|atm)\b/i.test(rawName)) {
    return false;
  }

  const hasWebsite = Boolean(place.contact?.websiteUri);
  const hasPhone = Boolean(place.contact?.phone);
  const ratingCount = Number(place.userRatingCount || 0);

  // Must have real establishment prominence on Google Maps:
  // - an official website, OR
  // - >= 15 Google Maps reviews, OR
  // - a phone number AND >= 5 reviews
  if (hasWebsite) return true;
  if (ratingCount >= 15) return true;
  if (hasPhone && ratingCount >= 5) return true;

  return false;
}

/**
 * Verify a live job posting actually belongs to the scanned establishment
 * (prevents unrelated city-wide jobs from leaking into livePostings).
 */
export function matchesEmployerName(employer, title, placeName) {
  const cleanTokens = (str) =>
    String(str || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !GENERIC_EMPLOYER_STOPWORDS.has(w));

  const placeTokens = cleanTokens(placeName);
  if (!placeTokens.length) return true;

  const targetText = `${employer || ''} ${title || ''}`.toLowerCase();
  const matched = placeTokens.filter((t) => targetText.includes(t));
  if (placeTokens.length === 1) return matched.length === 1;
  return matched.length >= Math.min(2, placeTokens.length) || matched.length / placeTokens.length >= 0.5;
}

export function haversineMeters(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

export function isRecentPosting(postedAt, now = new Date(), maxAgeDays = MAX_POSTING_AGE_DAYS) {
  if (!postedAt) return false;
  const parsed = postedAt instanceof Date ? postedAt : new Date(postedAt);
  if (Number.isNaN(parsed.getTime())) return false;
  const diffMs = now.getTime() - parsed.getTime();
  const minMs = -24 * 60 * 60 * 1000;
  const maxMs = maxAgeDays * 24 * 60 * 60 * 1000;
  return diffMs >= minMs && diffMs <= maxMs;
}

export function parseRelativeDate(text, now = new Date()) {
  if (!text || typeof text !== 'string') return null;
  const clean = text.trim().toLowerCase();
  if (clean === 'today' || clean === 'just posted' || clean.includes('hour')) {
    return now.toISOString();
  }
  const dayMatch = clean.match(/(\d+)\+?\s*day/);
  if (dayMatch) {
    const days = Number(dayMatch[1]);
    if (Number.isFinite(days)) {
      return new Date(now.getTime() - days * 86400000).toISOString();
    }
  }
  const weekMatch = clean.match(/(\d+)\+?\s*week/);
  if (weekMatch) {
    const weeks = Number(weekMatch[1]);
    if (Number.isFinite(weeks)) {
      return new Date(now.getTime() - weeks * 7 * 86400000).toISOString();
    }
  }
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

export function resolveEffectiveRegion(regionMode = 'both', countryCode = '') {
  if (regionMode === 'india' || regionMode === 'gulf') return regionMode;
  const cc = String(countryCode || '').toUpperCase().trim();
  if (cc === 'IN') return 'india';
  if (GULF_COUNTRIES.has(cc)) return 'gulf';
  return 'both';
}

export function buildPortalSearchLinks({
  placeName,
  city = '',
  countryCode = '',
  category = 'Other',
  keywords = '',
  regionMode = 'both',
  websiteUri = '',
}) {
  const name = String(placeName || '').trim();
  const quotedName = `"${name.replace(/"/g, '')}"`;
  const cleanCity = String(city || '').trim();
  const kw = String(keywords || '').trim();
  const qPlus = (s) => encodeURIComponent(s).replace(/%20/g, '+');
  const exactEmployerKw = [quotedName, kw].filter(Boolean).join(' ');
  const fullQuery = [quotedName, cleanCity, 'jobs', kw].filter(Boolean).join(' ');
  const officialQuery = [quotedName, 'careers OR vacancy OR hiring', cleanCity, kw].filter(Boolean).join(' ');
  const citySlug =
    (cleanCity || 'india').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'jobs';
  const nameSlug =
    [name, kw].filter(Boolean).join(' ').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'jobs';

  const effectiveRegion = resolveEffectiveRegion(regionMode, countryCode);
  const links = [];

  if (websiteUri && /^https?:\/\//i.test(websiteUri)) {
    try {
      const domain = new URL(websiteUri).hostname.replace(/^www\./, '');
      links.push({
        source: `Official site (${domain})`,
        title: `Careers on ${domain}${kw ? ` — ${kw}` : ''}`,
        url: `https://www.google.com/search?q=${qPlus(`site:${domain} careers OR jobs OR recruitment OR vacancy ${kw}`.trim())}&tbs=qdr:m`,
        matchType: 'portal_search',
        region: 'official',
      });
    } catch {
      // ignore invalid websiteUri
    }
  }

  links.push({
    source: 'Official careers (exact match)',
    title: `${name}${cleanCity ? ` (${cleanCity})` : ''}${kw ? ` — ${kw}` : ''} careers`,
    url: `https://www.google.com/search?q=${qPlus(officialQuery)}&tbs=qdr:m`,
    matchType: 'portal_search',
    region: 'official',
  });

  if (category === 'Government office' || category === 'School/University') {
    const govDomains =
      effectiveRegion === 'india'
        ? '(site:gov.in OR site:nic.in OR site:ncs.gov.in)'
        : effectiveRegion === 'gulf'
          ? '(site:gov.om OR site:gov.ae OR site:mol.gov.om)'
          : '(site:gov.in OR site:nic.in OR site:ncs.gov.in OR site:gov.om)';
    const govQuery = [quotedName, cleanCity, kw, 'recruitment OR vacancy', govDomains]
      .filter(Boolean)
      .join(' ');
    links.push({
      source: 'Official Government Portals',
      title: `Recruitment notices — ${name}`,
      url: `https://www.google.com/search?q=${qPlus(govQuery)}&tbs=qdr:m`,
      matchType: 'portal_search',
      region: 'official',
    });
  }

  if (effectiveRegion === 'india' || effectiveRegion === 'both') {
    links.push(
      {
        source: 'Naukri.com',
        title: `${name}${kw ? ` — ${kw}` : ''} on Naukri`,
        url: `https://www.naukri.com/${encodeURIComponent(nameSlug)}-jobs${cleanCity ? `-in-${encodeURIComponent(citySlug)}` : ''}?jobAge=${MAX_POSTING_AGE_DAYS}`,
        matchType: 'portal_search',
        region: 'india',
      },
      {
        source: 'Indeed India',
        title: `${name}${kw ? ` — ${kw}` : ''} on Indeed India`,
        url: `https://in.indeed.com/jobs?q=${qPlus(exactEmployerKw)}&l=${qPlus(cleanCity)}&fromage=${MAX_POSTING_AGE_DAYS}`,
        matchType: 'portal_search',
        region: 'india',
      }
    );
  }

  if (effectiveRegion === 'gulf' || effectiveRegion === 'both') {
    links.push(
      {
        source: 'Naukrigulf',
        title: `${name}${kw ? ` — ${kw}` : ''} on Naukrigulf`,
        url: `https://www.naukrigulf.com/jobs-in-${encodeURIComponent(citySlug)}?q=${qPlus(exactEmployerKw)}`,
        matchType: 'portal_search',
        region: 'gulf',
      },
      {
        source: 'Indeed Global',
        title: `${name}${kw ? ` — ${kw}` : ''} on Indeed`,
        url: `https://www.indeed.com/jobs?q=${qPlus(exactEmployerKw)}&l=${qPlus(cleanCity)}&fromage=${MAX_POSTING_AGE_DAYS}`,
        matchType: 'portal_search',
        region: 'gulf',
      },
      {
        source: 'GulfTalent',
        title: `${name}${kw ? ` — ${kw}` : ''} on GulfTalent`,
        url: `https://www.gulftalent.com/jobs?keywords=${qPlus([quotedName, cleanCity, kw].filter(Boolean).join(' '))}`,
        matchType: 'portal_search',
        region: 'gulf',
      },
      {
        source: 'Bayt',
        title: `${name}${kw ? ` — ${kw}` : ''} on Bayt`,
        url: `https://www.bayt.com/en/jobs/?q=${qPlus([quotedName, cleanCity, kw].filter(Boolean).join(' '))}`,
        matchType: 'portal_search',
        region: 'gulf',
      }
    );
  }

  links.push(
    {
      source: 'LinkedIn Jobs',
      title: `${name}${kw ? ` — ${kw}` : ''} on LinkedIn Jobs`,
      url: `https://www.linkedin.com/jobs/search/?keywords=${qPlus(exactEmployerKw)}&location=${qPlus(cleanCity)}&f_TPR=r${MAX_POSTING_AGE_DAYS * 86400}`,
      matchType: 'portal_search',
      region: 'global',
    },
    {
      source: 'Google Jobs',
      title: `${name}${kw ? ` — ${kw}` : ''} on Google Jobs`,
      url: `https://www.google.com/search?q=${qPlus(fullQuery)}&ibp=htl;jobs&tbs=qdr:m`,
      matchType: 'portal_search',
      region: 'global',
    }
  );

  const seen = new Set();
  return links.filter((l) => {
    if (seen.has(l.url)) return false;
    seen.add(l.url);
    return true;
  });
}

function isPrivateIp(ip) {
  if (!ip) return true;
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
    return false;
  }
  const lower = ip.toLowerCase();
  return (
    lower === '::1' ||
    lower.startsWith('fc') ||
    lower.startsWith('fd') ||
    lower.startsWith('fe80') ||
    lower.startsWith('::ffff:127.') ||
    lower.startsWith('::ffff:10.') ||
    lower.startsWith('::ffff:169.254.') ||
    lower.startsWith('::ffff:192.168.')
  );
}

async function isSafePublicHttpUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    const host = u.hostname.toLowerCase();
    if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return false;
    if (net.isIP(host)) return !isPrivateIp(host);
    const records = await dns.lookup(host, { all: true }).catch(() => []);
    if (!records.length) return false;
    return records.every((r) => !isPrivateIp(r.address));
  } catch {
    return false;
  }
}

async function fetchPublicText(url, timeoutMs = 3500, maxBytes = 260000) {
  if (!(await isSafePublicHttpUrl(url))) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      signal: ctrl.signal,
      redirect: 'follow',
      headers: {
        'User-Agent': 'PlaceJobsAlert/1.0 (+https://github.com/birwatkar123-collab/job-alters-as-per-location-)',
        Accept: 'text/html,application/xhtml+xml',
      },
    });
    if (!resp.ok) return null;
    const ct = resp.headers.get('content-type') || '';
    if (!ct.includes('html') && !ct.includes('json') && !ct.includes('xml')) return null;
    const reader = resp.body?.getReader();
    if (!reader) return null;
    let total = 0;
    const chunks = [];
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      chunks.push(value);
      if (total >= maxBytes) break;
    }
    return {
      finalUrl: resp.url || url,
      html: Buffer.concat(chunks).toString('utf8'),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function extractStructuredJobsAndContacts(html, baseUrl, placeName, keywords = '') {
  const postings = [];
  const emails = new Set();
  let careersUrl = '';
  const kwList = String(keywords || '')
    .toLowerCase()
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
  const foundEmails = html.match(emailRegex) || [];
  for (const em of foundEmails) {
    const low = em.toLowerCase();
    if (
      low.endsWith('.png') ||
      low.endsWith('.jpg') ||
      low.endsWith('.svg') ||
      low.endsWith('.webp') ||
      low.includes('example.com') ||
      low.includes('sentry.io') ||
      low.includes('wixpress.com')
    ) {
      continue;
    }
    emails.add(low);
  }
  const rankedEmails = [...emails].sort((a, b) => {
    const score = (e) => (/^(hr|careers|career|jobs|recruitment|talent|hiring|info|contact)@/.test(e) ? 0 : 1);
    return score(a) - score(b);
  });

  const linkRegex = /<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = linkRegex.exec(html)) !== null) {
    const href = m[1].trim();
    const label = m[2].replace(/<[^>]+>/g, ' ').trim();
    if (/\b(career|careers|jobs|vacanc|recruit|hiring|work with us|join us)\b/i.test(`${href} ${label}`)) {
      try {
        const resolved = new URL(href, baseUrl);
        if (resolved.protocol === 'https:' || resolved.protocol === 'http:') {
          careersUrl = resolved.toString();
          break;
        }
      } catch {
        // ignore bad href
      }
    }
  }

  const ldRegex = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  const collectNodes = (obj, out) => {
    if (!obj) return;
    if (Array.isArray(obj)) {
      obj.forEach((item) => collectNodes(item, out));
      return;
    }
    if (typeof obj === 'object') {
      const t = obj['@type'];
      const isJob = t === 'JobPosting' || (Array.isArray(t) && t.includes('JobPosting'));
      if (isJob) out.push(obj);
      if (obj['@graph']) collectNodes(obj['@graph'], out);
    }
  };

  let ldMatch;
  const jobNodes = [];
  while ((ldMatch = ldRegex.exec(html)) !== null) {
    try {
      const parsed = JSON.parse(ldMatch[1].trim());
      collectNodes(parsed, jobNodes);
    } catch {
      // skip invalid JSON-LD
    }
  }

  for (const job of jobNodes) {
    const postedAt = job.datePosted || null;
    if (!isRecentPosting(postedAt)) continue;
    const title = String(job.title || '').trim();
    if (!title) continue;
    const haystack = `${title} ${job.description || ''} ${job.hiringOrganization?.name || ''}`.toLowerCase();
    if (kwList.length && !kwList.some((k) => haystack.includes(k))) continue;
    const rawUrl = job.url || job.directApply || careersUrl || baseUrl;
    let url = baseUrl;
    try {
      url = new URL(String(rawUrl), baseUrl).toString();
    } catch {
      url = baseUrl;
    }
    if (!url.startsWith('https://') && !url.startsWith('http://')) continue;
    postings.push({
      title,
      employer: job.hiringOrganization?.name || placeName,
      source: 'Official Careers Page',
      url,
      postedAt: new Date(postedAt).toISOString(),
      matchType: 'live_posting',
      snippet: String(job.description || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180),
      contactEmail: rankedEmails[0] || '',
    });
  }

  return {
    postings,
    contactEmail: rankedEmails[0] || '',
    careersUrl,
  };
}

async function fetchSerpApiJobs({ placeName, city, keywords, apiKey }) {
  if (!apiKey) return [];
  const q = [`"${placeName}"`, city, keywords].filter(Boolean).join(' ');
  const u = new URL('https://serpapi.com/search.json');
  u.searchParams.set('engine', 'google_jobs');
  u.searchParams.set('q', q);
  u.searchParams.set('chips', 'date_posted:month');
  u.searchParams.set('api_key', apiKey);

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const resp = await fetch(u, { signal: ctrl.signal });
    if (!resp.ok) return [];
    const data = await resp.json();
    const results = Array.isArray(data?.jobs_results) ? data.jobs_results : [];
    const now = new Date();
    const out = [];
    for (const item of results.slice(0, 10)) {
      const postedAt = parseRelativeDate(item?.detected_extensions?.posted_at, now);
      if (!isRecentPosting(postedAt, now)) continue;
      const employer = String(item.company_name || '').trim();
      const title = String(item.title || 'Open Role').trim();
      if (!matchesEmployerName(employer, title, placeName)) continue;
      const applyLink =
        item?.apply_options?.[0]?.link ||
        item?.share_link ||
        item?.related_links?.[0]?.link ||
        '';
      if (!applyLink.startsWith('https://')) continue;
      out.push({
        title,
        employer: employer || placeName,
        source: String(item.via || 'Google Jobs').replace(/^via\s+/i, '').trim(),
        url: applyLink,
        postedAt,
        matchType: 'live_posting',
        snippet: String(item.description || '').replace(/\s+/g, ' ').trim().slice(0, 180),
      });
    }
    return out;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJSearchJobs({ placeName, city, keywords, rapidApiKey }) {
  if (!rapidApiKey) return [];
  const q = [`"${placeName}"`, keywords, city ? `in ${city}` : ''].filter(Boolean).join(' ');
  const u = new URL('https://jsearch.p.rapidapi.com/search');
  u.searchParams.set('query', q);
  u.searchParams.set('date_posted', 'month');
  u.searchParams.set('num_pages', '1');

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const resp = await fetch(u, {
      signal: ctrl.signal,
      headers: {
        'X-RapidAPI-Key': rapidApiKey,
        'X-RapidAPI-Host': 'jsearch.p.rapidapi.com',
      },
    });
    if (!resp.ok) return [];
    const data = await resp.json();
    const results = Array.isArray(data?.data) ? data.data : [];
    const now = new Date();
    const out = [];
    for (const item of results.slice(0, 10)) {
      const postedAt = item.job_posted_at_datetime_utc || null;
      if (!isRecentPosting(postedAt, now)) continue;
      const employer = String(item.employer_name || '').trim();
      const title = String(item.job_title || 'Open Role').trim();
      if (!matchesEmployerName(employer, title, placeName)) continue;
      const applyLink = item.job_apply_link || item.job_google_link || '';
      if (!applyLink.startsWith('https://')) continue;
      out.push({
        title,
        employer: employer || placeName,
        source: String(item.job_publisher || 'Job Portal').trim(),
        url: applyLink,
        postedAt,
        matchType: 'live_posting',
        snippet: String(item.job_description || '').replace(/\s+/g, ' ').trim().slice(0, 180),
      });
    }
    return out;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export async function discoverJobsForPlace({
  placeName,
  category = 'Other',
  city = '',
  countryCode = '',
  keywords = '',
  regionMode = 'both',
  websiteUri = '',
  phone = '',
}) {
  const providersUsed = ['portal_search_30d'];
  let livePostings = [];
  let contactEmail = '';
  let careersUrl = '';

  if (websiteUri && /^https?:\/\//i.test(websiteUri)) {
    const home = await fetchPublicText(websiteUri);
    if (home?.html) {
      providersUsed.push('official_website');
      const extracted = extractStructuredJobsAndContacts(home.html, home.finalUrl, placeName, keywords);
      livePostings.push(...extracted.postings);
      contactEmail = extracted.contactEmail;
      careersUrl = extracted.careersUrl;

      if (careersUrl && careersUrl !== home.finalUrl && livePostings.length === 0) {
        const careerPage = await fetchPublicText(careersUrl);
        if (careerPage?.html) {
          const careerData = extractStructuredJobsAndContacts(
            careerPage.html,
            careerPage.finalUrl,
            placeName,
            keywords
          );
          livePostings.push(...careerData.postings);
          if (!contactEmail && careerData.contactEmail) {
            contactEmail = careerData.contactEmail;
          }
        }
      }
    }
  }

  const [serpJobs, jsearchJobs] = await Promise.all([
    fetchSerpApiJobs({ placeName, city, keywords, apiKey: process.env.SERPAPI_API_KEY }),
    fetchJSearchJobs({ placeName, city, keywords, rapidApiKey: process.env.RAPIDAPI_KEY }),
  ]);
  if (process.env.SERPAPI_API_KEY) providersUsed.push('serpapi_google_jobs');
  if (process.env.RAPIDAPI_KEY) providersUsed.push('jsearch_rapidapi');
  livePostings.push(...serpJobs, ...jsearchJobs);

  const seenUrls = new Set();
  livePostings = livePostings.filter((p) => {
    if (!p.url || seenUrls.has(p.url)) return false;
    seenUrls.add(p.url);
    return true;
  });

  const effectiveRegion = resolveEffectiveRegion(regionMode, countryCode);
  const portalLinks = buildPortalSearchLinks({
    placeName,
    city,
    countryCode,
    category,
    keywords,
    regionMode,
    websiteUri,
  });

  return {
    livePostings,
    portalLinks,
    effectiveRegion,
    liveJobApiConfigured: Boolean(process.env.SERPAPI_API_KEY || process.env.RAPIDAPI_KEY),
    contact: {
      phone: phone || '',
      email: contactEmail || '',
      websiteUri: websiteUri || '',
      careersUrl: careersUrl || '',
    },
    providersUsed,
    scannedAt: new Date().toISOString(),
  };
}
