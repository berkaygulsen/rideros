import { useEffect, useRef } from "react";
import { StyleSheet, Text, View } from "react-native";
import * as Location from "expo-location";
import MapView, {
  Marker,
  Polyline,
  PROVIDER_DEFAULT,
  type Region,
} from "react-native-maps";

import type { HazardPin, RideMember, RiderState } from "@/lib/api";
import type { SosBroadcast } from "@/hooks/useRideSocket";
import { HAZARD_GLYPH, hazardColor } from "@/lib/hazards-ui";
import { colors, radius, space, type } from "@/theme/tokens";

/** Roughly a city block at Istanbul's latitude: close enough to read names. */
const DEFAULT_DELTA = 0.02;

/**
 * Where the map sits before it knows anything.
 *
 * An unframed MapView falls back to its own default region, which is the whole
 * world. Zoomed that far out, in dark mode, over water, it reads as an empty
 * rectangle -- a rider looking at it says the map is broken, and they are not
 * wrong to. Anything real beats that, and the first fix replaces it within a
 * second anyway.
 */
const FALLBACK_REGION: Region = {
  latitude: 41.015,
  longitude: 28.979,
  latitudeDelta: 0.4,
  longitudeDelta: 0.4,
};

export type FollowMode = "free" | "me" | "leader";

type RideMapProps = {
  riders: RiderState[];
  members: RideMember[];
  selfId: string;
  leaderId: string | null;
  alerts: SosBroadcast[];
  /** What is on the road around here, as the road watch last fetched it. */
  hazards?: HazardPin[];
  /**
   * The rider's own trace, kept on this phone.
   *
   * This is the whole of what survives losing signal. The tiles do not: Apple
   * Maps and Google Maps will not let an app cache them, so the rectangle
   * underneath this line may well be blank in a valley. A line and the pins
   * in the right relative places still answer "did I pass that junction?",
   * which is what a rider actually needs. See src/lib/offline.ts.
   */
  trace?: { lat: number; lng: number }[];
  /** Tapping a pin: the rider wants to confirm it or take their own back. */
  onHazardPress?: (hazard: HazardPin) => void;
  follow: FollowMode;
  /**
   * A point to jump to once, identified by `key` so the same coordinates can
   * be requested again. Used by "show on map" on an SOS.
   */
  focus?: { lat: number; lng: number; key: string } | null;
  /** The rider moved the map themselves, so following should stop. */
  onPanned: () => void;
};

export function RideMap({
  riders,
  members,
  selfId,
  leaderId,
  alerts,
  hazards = [],
  trace = [],
  onHazardPress,
  follow,
  focus,
  onPanned,
}: RideMapProps) {
  const map = useRef<MapView | null>(null);
  const names = new Map(
    members.map((m) => [m.user_id, m.display_name || m.username]),
  );

  const target =
    follow === "me"
      ? riders.find((r) => r.user_id === selfId)
      : follow === "leader"
        ? riders.find((r) => r.user_id === leaderId)
        : undefined;

  const lat = target?.lat;
  const lng = target?.lng;
  // Positions arrive over the socket a moment after the map mounts, so the
  // first render usually has none and initialRegion cannot be set. Until the
  // map has been framed once, move with a region rather than a camera: a
  // camera keeps the zoom it already has, which at that point is the whole
  // world — the rider ends up as a dot somewhere over a continent.
  const framed = useRef(false);
  useEffect(() => {
    if (lat == null || lng == null) {
      return;
    }
    const center = { latitude: lat, longitude: lng };
    if (!framed.current) {
      framed.current = true;
      map.current?.animateToRegion(
        {
          ...center,
          latitudeDelta: DEFAULT_DELTA,
          longitudeDelta: DEFAULT_DELTA,
        },
        500,
      );
      return;
    }
    map.current?.animateCamera({ center }, { duration: 500 });
  }, [lat, lng]);

  // A requested point wins over whatever is being followed, and only moves the
  // map once per request: re-centring on every render would fight the rider.
  // The socket delivers the first position a moment after the map mounts, and
  // on a ride that has just gone live it can be several seconds. Frame on the
  // phone's own last known position in the meantime: no maxAge, because a fix
  // from an hour ago still points at the right city, and reading it wakes no
  // GPS. Whoever frames first wins; the rider's real position takes over.
  useEffect(() => {
    let cancelled = false;
    Location.getLastKnownPositionAsync()
      .then((fix) => {
        if (cancelled || framed.current || !fix) {
          return;
        }
        framed.current = true;
        map.current?.animateToRegion(
          {
            latitude: fix.coords.latitude,
            longitude: fix.coords.longitude,
            latitudeDelta: DEFAULT_DELTA,
            longitudeDelta: DEFAULT_DELTA,
          },
          0,
        );
      })
      .catch(() => {
        // No permission, no stored fix: the fallback region already showed a map.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const focusKey = focus?.key ?? null;
  useEffect(() => {
    if (!focus || focusKey == null) {
      return;
    }
    framed.current = true;
    map.current?.animateToRegion(
      {
        latitude: focus.lat,
        longitude: focus.lng,
        latitudeDelta: DEFAULT_DELTA,
        longitudeDelta: DEFAULT_DELTA,
      },
      500,
    );
    // focus is re-created each render; the key is what identifies the request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusKey]);

  const initial: Region | undefined =
    riders.length > 0
      ? {
          latitude: riders[0].lat,
          longitude: riders[0].lng,
          latitudeDelta: DEFAULT_DELTA,
          longitudeDelta: DEFAULT_DELTA,
        }
      : undefined;

  return (
    <MapView
      ref={map}
      provider={PROVIDER_DEFAULT}
      style={StyleSheet.absoluteFill}
      initialRegion={initial ?? FALLBACK_REGION}
      userInterfaceStyle="dark"
      showsUserLocation={false}
      showsMyLocationButton={false}
      showsCompass
      toolbarEnabled={false}
      onPanDrag={onPanned}
    >
      {trace.length > 1 ? (
        <Polyline
          coordinates={trace.map((p) => ({ latitude: p.lat, longitude: p.lng }))}
          strokeColor={colors.accent}
          strokeWidth={3}
        />
      ) : null}
      {riders.map((rider) => (
        <Marker
          key={rider.user_id}
          coordinate={{ latitude: rider.lat, longitude: rider.lng }}
          anchor={{ x: 0.5, y: 0.5 }}
          tracksViewChanges={false}
          title={names.get(rider.user_id) ?? ""}
          description={speedLabel(rider.speed)}
        >
          <RiderMarker
            name={names.get(rider.user_id) ?? "?"}
            isSelf={rider.user_id === selfId}
            isLeader={rider.user_id === leaderId}
            online={rider.online}
            heading={rider.heading}
          />
        </Marker>
      ))}

      {/* Under the riders and under the alerts: a pin must never hide the
          person it is warning, and nothing may hide an SOS. */}
      {hazards.map((hazard) => (
        <Marker
          key={hazard.id}
          coordinate={{ latitude: hazard.lat, longitude: hazard.lng }}
          anchor={{ x: 0.5, y: 0.5 }}
          tracksViewChanges={false}
          onPress={onHazardPress ? () => onHazardPress(hazard) : undefined}
        >
          <View
            style={[
              styles.hazard,
              { borderColor: hazardColor(hazard.kind) },
              // The fixed layer reads differently on purpose: a gantry that
              // is always there is not news, and should not look like news.
              hazard.permanent && styles.hazardPermanent,
            ]}
          >
            <Text style={styles.hazardGlyph}>{HAZARD_GLYPH[hazard.kind] ?? "⚠"}</Text>
          </View>
        </Marker>
      ))}

      {alerts
        .filter((alert) => alert.lat != null && alert.lng != null)
        .map((alert) => (
          <Marker
            key={alert.id}
            coordinate={{
              latitude: alert.lat as number,
              longitude: alert.lng as number,
            }}
            anchor={{ x: 0.5, y: 0.5 }}
            tracksViewChanges={false}
            title={alert.name}
            description={alert.note}
          >
            <View style={styles.sos}>
              <Text style={styles.sosLabel}>SOS</Text>
            </View>
          </Marker>
        ))}
    </MapView>
  );
}

function RiderMarker({
  name,
  isSelf,
  isLeader,
  online,
  heading,
}: {
  name: string;
  isSelf: boolean;
  isLeader: boolean;
  online: boolean;
  heading?: number;
}) {
  return (
    <View style={styles.markerWrap}>
      {heading != null ? (
        <View
          style={[styles.arrow, { transform: [{ rotate: `${heading}deg` }] }]}
        >
          <View style={[styles.arrowHead, isSelf && styles.arrowHeadSelf]} />
        </View>
      ) : null}
      <View
        style={[
          styles.marker,
          isSelf && styles.markerSelf,
          isLeader && styles.markerLeader,
          !online && styles.markerOffline,
        ]}
      >
        <Text style={styles.markerLabel}>{name.slice(0, 2).toUpperCase()}</Text>
      </View>
    </View>
  );
}

function speedLabel(speed?: number): string {
  if (speed == null) {
    return "";
  }
  return `${Math.round(speed * 3.6)} km/h`;
}

const MARKER = 38;
const ARROW = 58;

const styles = StyleSheet.create({
  markerWrap: {
    width: ARROW,
    height: ARROW,
    alignItems: "center",
    justifyContent: "center",
  },
  arrow: {
    ...StyleSheet.absoluteFillObject,
    alignItems: "center",
  },
  arrowHead: {
    width: 0,
    height: 0,
    borderLeftWidth: 7,
    borderRightWidth: 7,
    borderBottomWidth: 11,
    borderLeftColor: "transparent",
    borderRightColor: "transparent",
    borderBottomColor: colors.text,
  },
  arrowHeadSelf: {
    borderBottomColor: colors.accent,
  },
  marker: {
    width: MARKER,
    height: MARKER,
    borderRadius: MARKER / 2,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 2,
    borderColor: colors.text,
    alignItems: "center",
    justifyContent: "center",
  },
  markerSelf: {
    backgroundColor: colors.accent,
    borderColor: colors.text,
  },
  markerLeader: {
    borderColor: colors.success,
    borderWidth: 3,
  },
  markerOffline: {
    opacity: 0.45,
  },
  markerLabel: {
    color: colors.text,
    fontSize: type.caption,
    fontWeight: "800",
  },
  hazard: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.surface,
    borderWidth: 2,
  },
  hazardPermanent: {
    opacity: 0.75,
    borderStyle: "dashed",
  },
  hazardGlyph: {
    fontSize: 16,
  },
  sos: {
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    borderRadius: radius.sm,
    backgroundColor: colors.danger,
    borderWidth: 2,
    borderColor: colors.text,
  },
  sosLabel: {
    color: colors.text,
    fontSize: type.caption,
    fontWeight: "800",
  },
});
