/**
 * The parts of the hazard map that need the theme and the translations, kept
 * out of `hazards.ts` so that file stays importable by `node --test` with no
 * aliases to resolve. Same split as garage.ts / garage-ui.ts.
 */
import { spokenDistanceM } from './announce';
import { colors } from '@/theme/tokens';

/**
 * A glyph per kind. Emoji rather than an icon set because they are legible at
 * 44 points on a map pin, need no asset pipeline, and already exist in the
 * system font on both platforms — and because a pin a rider cannot identify
 * at a glance is a pin they will not act on.
 *
 * ponytail: drawn icons would be sharper and would match the rest of the
 * interface. Worth doing when there is a designer; not worth blocking the
 * feature on.
 */
export const HAZARD_GLYPH: Record<string, string> = {
  speed_camera: '📷',
  police: '🚓',
  accident: '💥',
  oil: '🛢️',
  gravel: '⚠️',
  roadworks: '🚧',
  pothole: '🕳️',
  animal: '🦌',
};

/**
 * The colour of a pin. Three buckets rather than eight, because a rider at
 * speed reads colour before shape: red is "this will put you down", orange is
 * "this will cost you", grey-blue is "the road is like this here".
 */
export function hazardColor(kind: string): string {
  switch (kind) {
    case 'accident':
    case 'oil':
    case 'gravel':
    case 'animal':
      return colors.danger;
    case 'speed_camera':
    case 'police':
      return colors.accent;
    default:
      return colors.muted;
  }
}

/** What to call a hazard, in the rider's own language. */
export function hazardLabel(t: (key: string) => string, kind: string): string {
  return t(`hazard.kind.${kind}`);
}

/**
 * A distance a synthesiser can read out loud without taking four seconds
 * over it. Below a kilometre in hundreds of metres, above it in halves of a
 * kilometre — which is how a person would say it, and all the precision a
 * warning at 130 km/h can honestly claim.
 */
export function spokenDistance(
  t: (key: string, options?: Record<string, unknown>) => string,
  language: string,
  distanceM: number,
): string {
  const rounded = spokenDistanceM(distanceM);
  if (rounded < 1000) {
    return t('hazard.speech.metres', { m: rounded });
  }
  const km = rounded / 1000;
  // Written out by hand rather than through Intl: the decimal comma has to
  // come out the same under Hermes on both platforms, and "1.5 km" read
  // aloud by a Turkish voice is "bir nokta beş".
  const text = Number.isInteger(km)
    ? String(km)
    : km.toFixed(1).replace('.', language === 'tr' ? ',' : '.');
  return t('hazard.speech.km', { km: text });
}

/**
 * What the helmet hears.
 *
 * Terse above motorway speed: at 140 km/h the wind takes everything after the
 * first word, so the first word is the one that matters. Below it there is
 * room to say how far, which is what lets a rider roll off rather than brake.
 */
export function hazardPhrase(
  t: (key: string, options?: Record<string, unknown>) => string,
  language: string,
  kind: string,
  distanceM: number,
  terse: boolean,
): string {
  const name = t(`hazard.kind.${kind}`);
  if (terse) {
    return name;
  }
  return t('hazard.speech.ahead', {
    hazard: name,
    distance: spokenDistance(t, language, distanceM),
  });
}

/** How long a pin has left, for the line under it on the map sheet. */
export function remainingLabel(
  t: (key: string, options?: Record<string, unknown>) => string,
  hazard: { permanent: boolean; expires_at: string | null },
  now: number = Date.now(),
): string {
  if (hazard.permanent) {
    return t('hazard.permanent');
  }
  if (!hazard.expires_at) {
    return '';
  }
  const left = new Date(hazard.expires_at).getTime() - now;
  if (Number.isNaN(left) || left <= 0) {
    return t('hazard.expired');
  }
  const hours = Math.floor(left / 3_600_000);
  if (hours >= 24) {
    return t('hazard.leftDays', { days: Math.round(hours / 24) });
  }
  if (hours >= 1) {
    return t('hazard.leftHours', { hours });
  }
  return t('hazard.leftMinutes', { minutes: Math.max(1, Math.round(left / 60_000)) });
}
