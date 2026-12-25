import React, { useEffect, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useMap,
} from '@vis.gl/react-google-maps';
import type { NearbyPlace } from '../types';

interface LiveMapProps {
  center: { lat: number; lng: number };
  userPosition: { lat: number; lng: number } | null;
  places: NearbyPlace[];
  selectedPlaceId: string | null;
  onSelectPlace: (place: NearbyPlace) => void;
  onMapPick: (coords: { lat: number; lng: number }) => void;
}

function MapViewportSync({ center }: { center: { lat: number; lng: number } }) {
  const map = useMap();
  useEffect(() => {
    if (!map) return;
    map.panTo(center);
  }, [map, center.lat, center.lng]);
  return null;
}

export function LiveMap({
  center,
  userPosition,
  places,
  selectedPlaceId,
  onSelectPlace,
  onMapPick,
}: LiveMapProps) {
  const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '';
  const mapId = import.meta.env.VITE_GOOGLE_MAPS_MAP_ID || 'DEMO_MAP_ID';
  const [authError, setAuthError] = useState<string | null>(null);
  const [infoPlace, setInfoPlace] = useState<NearbyPlace | null>(null);

  useEffect(() => {
    const win = window as unknown as { gm_authFailure?: () => void };
    win.gm_authFailure = () => {
      setAuthError(
        'Google Maps authentication failed. Verify the client API key restrictions and enabled Maps JavaScript API.'
      );
    };
    return () => {
      win.gm_authFailure = undefined;
    };
  }, []);

  if (!apiKey || authError) {
    return (
      <div className="alert-banner" role="alert">
        {authError ??
          'Map display requires VITE_GOOGLE_MAPS_API_KEY. Live place scanning still works via the scan button.'}
      </div>
    );
  }

  return (
    <APIProvider apiKey={apiKey}>
      <div className="map-shell">
        <GoogleMap
          defaultCenter={center}
          defaultZoom={16}
          mapId={mapId}
          internalUsageAttributionIds={['gmp_git_agentskills_v1']}
          gestureHandling="greedy"
          style={{ width: '100%', height: '100%' }}
          onClick={(ev) => {
            const ll = ev.detail?.latLng;
            if (ll && typeof ll.lat === 'number' && typeof ll.lng === 'number') {
              onMapPick({ lat: ll.lat, lng: ll.lng });
            }
          }}
        >
          <MapViewportSync center={center} />

          {userPosition && (
            <AdvancedMarker position={userPosition} title="Your live location">
              <div className="user-pulse-dot" aria-label="Your current location" />
            </AdvancedMarker>
          )}

          {places.map((place) => {
            if (!place.position) return null;
            const isSelected = place.placeId === selectedPlaceId;
            return (
              <AdvancedMarker
                key={place.placeId}
                position={place.position}
                title={place.name}
                onClick={() => {
                  setInfoPlace(place);
                  onSelectPlace(place);
                }}
              >
                <Pin
                  background={isSelected ? '#10b981' : '#2563eb'}
                  glyphColor="#ffffff"
                  borderColor={isSelected ? '#065f46' : '#1e3a8a'}
                />
              </AdvancedMarker>
            );
          })}

          {infoPlace && infoPlace.position && (
            <InfoWindow
              position={infoPlace.position}
              onCloseClick={() => setInfoPlace(null)}
            >
              <div className="map-infowindow">
                <strong>{infoPlace.name}</strong>
                <div className="map-infowindow-cat">
                  {infoPlace.category}
                  {infoPlace.distanceMeters != null ? ` • ${infoPlace.distanceMeters} m` : ''}
                </div>
                <p>{infoPlace.formattedAddress}</p>
                {infoPlace.contact.phone && <div>Tel: {infoPlace.contact.phone}</div>}
              </div>
            </InfoWindow>
          )}
        </GoogleMap>
      </div>
    </APIProvider>
  );
}
