export type AlertStatus = 'new' | 'saved' | 'applied' | 'dismissed';
export type RegionMode = 'both' | 'india' | 'gulf';

export const ALL_CATEGORIES = [
  'Mall',
  'Hospital',
  'Government office',
  'Rehab centre',
  'Corporate office',
  'Coffee shop',
  'Hotel',
  'School/University',
  'Clinic',
] as const;

export interface PlaceContact {
  phone: string;
  nationalPhone?: string;
  email?: string;
  websiteUri: string;
  careersUrl?: string;
  googleMapsUri: string;
}

export interface NearbyPlace {
  placeId: string;
  name: string;
  category: string;
  primaryTypeLabel: string;
  formattedAddress: string;
  city: string;
  countryCode: string;
  position: { lat: number; lng: number } | null;
  distanceMeters: number | null;
  businessStatus: string;
  contact: PlaceContact;
}

export interface LiveJobPosting {
  title: string;
  employer: string;
  source: string;
  url: string;
  postedAt: string;
  matchType: 'live_posting';
  snippet?: string;
  contactEmail?: string;
}

export interface PortalSearchLink {
  source: string;
  title: string;
  url: string;
  matchType: 'portal_search';
  region: string;
}

export interface JobScanResult {
  placeName: string;
  category: string;
  city: string;
  livePostings: LiveJobPosting[];
  portalLinks: PortalSearchLink[];
  effectiveRegion?: string;
  liveJobApiConfigured?: boolean;
  contact: {
    phone: string;
    email: string;
    websiteUri: string;
    careersUrl: string;
  };
  providersUsed: string[];
  scannedAt: string;
}

export interface SavedJobAlert {
  id: string;
  ownerId: string;
  placeId: string;
  placeName: string;
  category: string;
  city: string;
  title: string;
  source: string;
  url: string;
  matchType: 'live_posting' | 'portal_search';
  postedAt: string;
  contactPhone: string;
  contactEmail: string;
  websiteUri: string;
  status: AlertStatus;
  createdAt: string;
  updatedAt: string;
}

export interface MutedPlace {
  id: string;
  ownerId: string;
  placeId: string;
  label: string;
  mutedUntil: string;
  createdAt: string;
}

export interface ScanPreferences {
  ownerId: string;
  categories: string[];
  keywords: string;
  regionMode: RegionMode;
  radiusMeters: number;
  dwellMinutes: number;
  cooldownDays: number;
  updatedAt: string;
}
