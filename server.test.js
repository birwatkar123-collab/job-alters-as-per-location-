import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPortalSearchLinks,
  extractStructuredJobsAndContacts,
  inferCategoryFromPlaceTypes,
  isQualityEstablishment,
  isRecentPosting,
  matchesEmployerName,
  resolveEffectiveRegion,
} from './jobDiscovery.js';

test('inferCategoryFromPlaceTypes maps malls, hospitals, and government offices', () => {
  assert.equal(inferCategoryFromPlaceTypes(['shopping_mall', 'establishment'], 'shopping_mall'), 'Mall');
  assert.equal(inferCategoryFromPlaceTypes(['hospital'], 'hospital'), 'Hospital');
  assert.equal(inferCategoryFromPlaceTypes(['government_office'], 'government_office'), 'Government office');
  assert.equal(inferCategoryFromPlaceTypes(['medical_clinic'], 'medical_clinic', 'Apex Rehab Clinic'), 'Rehab centre');
});

test('isQualityEstablishment rejects 0-review spam pins and neighborhood names, keeps verified places', () => {
  assert.equal(
    isQualityEstablishment({ name: 'HR', userRatingCount: 0, contact: { phone: '+91 80 4701 6088', websiteUri: '' } }),
    false
  );
  assert.equal(
    isQualityEstablishment({ name: 'Sakshi', userRatingCount: 0, contact: { phone: '', websiteUri: '' } }),
    false
  );
  assert.equal(
    isQualityEstablishment({
      name: 'Andheri West',
      city: 'Mumbai',
      sublocality: 'Andheri West',
      userRatingCount: 50,
      contact: { phone: '', websiteUri: '' },
    }),
    false
  );
  assert.equal(
    isQualityEstablishment({
      name: 'Kokilaben Dhirubhai Ambani Hospital',
      city: 'Mumbai',
      userRatingCount: 12000,
      contact: { phone: '+91 22 4269 6969', websiteUri: 'https://www.kokilabenhospital.com/' },
    }),
    true
  );
});

test('matchesEmployerName prevents unrelated city-wide jobs from leaking into live postings', () => {
  assert.equal(matchesEmployerName('Kokilaben Dhirubhai Ambani Hospital', 'Staff Nurse', 'Kokilaben Dhirubhai Ambani Hospital'), true);
  assert.equal(matchesEmployerName('Random Staffing LLC', 'Delivery Driver', 'Kokilaben Dhirubhai Ambani Hospital'), false);
});

test('resolveEffectiveRegion auto-matches India vs Gulf by countryCode', () => {
  assert.equal(resolveEffectiveRegion('both', 'IN'), 'india');
  assert.equal(resolveEffectiveRegion('both', 'OM'), 'gulf');
  assert.equal(resolveEffectiveRegion('gulf', 'IN'), 'gulf');
  assert.equal(resolveEffectiveRegion('both', ''), 'both');
});

test('isRecentPosting strictly allows <= 30 days and excludes undated or stale items', () => {
  const now = new Date('2026-12-25T12:00:00Z');
  assert.equal(isRecentPosting('2026-12-10T00:00:00Z', now), true);
  assert.equal(isRecentPosting('2026-11-25T12:00:00Z', now), true);
  assert.equal(isRecentPosting('2026-11-20T00:00:00Z', now), false);
  assert.equal(isRecentPosting('', now), false);
  assert.equal(isRecentPosting(null, now), false);
});

test('buildPortalSearchLinks scopes India places to India portals and quotes employer name', () => {
  const links = buildPortalSearchLinks({
    placeName: 'District Collectorate',
    city: 'Mumbai',
    countryCode: 'IN',
    category: 'Government office',
    keywords: 'clerk',
    regionMode: 'both',
    websiteUri: 'https://mumbai.gov.in',
  });
  const sources = links.map((l) => l.source);
  assert.ok(sources.includes('Naukri.com'));
  assert.ok(sources.includes('Indeed India'));
  assert.ok(sources.includes('Official Government Portals'));
  assert.ok(!sources.includes('Naukrigulf'));
  assert.ok(!sources.includes('Bayt'));
  assert.ok(links.some((l) => l.url.includes('%22District+Collectorate%22')));
});

test('extractStructuredJobsAndContacts extracts JSON-LD JobPosting <= 30 days and HR email', () => {
  const recentDate = new Date(Date.now() - 3 * 86400000).toISOString();
  const staleDate = new Date(Date.now() - 45 * 86400000).toISOString();
  const html = `
    <html>
      <body>
        <a href="/careers">Careers at City Hospital</a>
        <p>Send CV to careers@cityhospital.org</p>
        <script type="application/ld+json">
          [
            {
              "@type": "JobPosting",
              "title": "Senior Physiotherapist",
              "datePosted": "${recentDate}",
              "url": "https://cityhospital.org/jobs/physio",
              "description": "Full-time clinical role"
            },
            {
              "@type": "JobPosting",
              "title": "Old Archived Role",
              "datePosted": "${staleDate}",
              "url": "https://cityhospital.org/jobs/old"
            }
          ]
        </script>
      </body>
    </html>
  `;
  const result = extractStructuredJobsAndContacts(html, 'https://cityhospital.org', 'City Hospital');
  assert.equal(result.contactEmail, 'careers@cityhospital.org');
  assert.equal(result.careersUrl, 'https://cityhospital.org/careers');
  assert.equal(result.postings.length, 1);
  assert.equal(result.postings[0].title, 'Senior Physiotherapist');
});
