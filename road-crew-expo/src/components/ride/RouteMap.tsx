import { StyleSheet } from 'react-native';
import MapView, { Marker, Polyline, PROVIDER_DEFAULT, type Region } from 'react-native-maps';

import type { HistoryEvent, TrackPoint } from '@/lib/api';
import { colors } from '@/theme/tokens';

type RouteMapProps = {
  route: TrackPoint[];
  events: HistoryEvent[];
};

/** The finished ride: its line on the map, with whatever happened on it. */
export function RouteMap({ route, events }: RouteMapProps) {
  const coordinates = route.map((p) => ({ latitude: p.lat, longitude: p.lng }));

  return (
    <MapView
      provider={PROVIDER_DEFAULT}
      initialRegion={regionFor(route)}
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

/**
 * The region is computed rather than fitted: fitToCoordinates needs a measured,
 * ready map, and losing that race left the whole city on screen instead of the
 * ride.
 */
function regionFor(route: TrackPoint[]): Region | undefined {
  if (route.length === 0) {
    return undefined;
  }
  const lats = route.map((p) => p.lat);
  const lngs = route.map((p) => p.lng);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  return {
    latitude: (minLat + maxLat) / 2,
    longitude: (minLng + maxLng) / 2,
    // A little air around the line, and a floor so a ride that went nowhere
    // does not zoom to the pavement.
    latitudeDelta: Math.max((maxLat - minLat) * 1.4, 0.01),
    longitudeDelta: Math.max((maxLng - minLng) * 1.4, 0.01),
  };
}
