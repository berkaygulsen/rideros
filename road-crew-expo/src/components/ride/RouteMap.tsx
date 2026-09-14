import { useEffect, useRef } from 'react';
import { StyleSheet } from 'react-native';
import MapView, { Marker, Polyline, PROVIDER_DEFAULT } from 'react-native-maps';

import type { HistoryEvent, TrackPoint } from '@/lib/api';
import { colors } from '@/theme/tokens';

type RouteMapProps = {
  route: TrackPoint[];
  events: HistoryEvent[];
};

/** The finished ride: its line on the map, with whatever happened on it. */
export function RouteMap({ route, events }: RouteMapProps) {
  const map = useRef<MapView | null>(null);
  const coordinates = route.map((p) => ({ latitude: p.lat, longitude: p.lng }));

  useEffect(() => {
    if (coordinates.length < 2) {
      return;
    }
    // Wait for layout: fitToCoordinates on an unmeasured map does nothing.
    const timer = setTimeout(() => {
      map.current?.fitToCoordinates(coordinates, {
        edgePadding: { top: 48, right: 48, bottom: 48, left: 48 },
        animated: false,
      });
    }, 300);
    return () => clearTimeout(timer);
    // Re-fitting on every render would fight the rider panning the map.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route.length]);

  return (
    <MapView
      ref={map}
      provider={PROVIDER_DEFAULT}
      style={StyleSheet.absoluteFill}
      userInterfaceStyle="dark"
      toolbarEnabled={false}
    >
      {coordinates.length > 1 ? (
        <Polyline coordinates={coordinates} strokeColor={colors.accent} strokeWidth={4} />
      ) : null}
      {coordinates.length > 0 ? (
        <Marker coordinate={coordinates[0]} pinColor={colors.success} />
      ) : null}
      {coordinates.length > 1 ? (
        <Marker coordinate={coordinates[coordinates.length - 1]} pinColor={colors.muted} />
      ) : null}
      {events
        .filter((event) => event.lat != null && event.lng != null)
        .map((event) => (
          <Marker
            key={event.id}
            coordinate={{ latitude: event.lat as number, longitude: event.lng as number }}
            pinColor={colors.danger}
            title={event.display_name ?? event.type}
            description={event.payload?.note ?? ''}
          />
        ))}
    </MapView>
  );
}
