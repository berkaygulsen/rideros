/**
 * The card a rider posts on Sunday evening.
 *
 * Berk's ride ends, six people take their helmets off, and the thing that
 * gets shared is a blurry selfie in a car park because nothing else exists.
 * This is the something else: the shape of the road they rode, the figures
 * they argued about at the çay bahçesi, and a small logo. It is the growth
 * engine, so it is treated as a product rather than as an export button.
 *
 * Everything here is pure geometry and formatting. It produces the numbers
 * and the path string; `RideCard.tsx` turns them into react-native-svg
 * elements, and the SVG rasterises itself with the `toDataURL` that
 * react-native-svg already has. That is the whole reason this is drawn rather
 * than screenshotted: capturing a view needs a native module and a dev-client
 * rebuild, and a route drawn as a path is sharper, smaller, brandable, and
 * carries no map tiles we would have to be licensed to redistribute.
 *
 * What is deliberately not on the card: top speed, average speed, any lap
 * time, any ranking. The only number here that came out of going quickly is
 * the lean angle, and it is on the card as a memory of one corner rather than
 * as a score — which is exactly how the product plan puts it.
 *
 * No imports: read by `node --test` as well as by the app.
 */

/** One saved fix from a finished ride. Mirrors the history route shape. */
export type CardPoint = { lat: number; lng: number };

/** Instagram's portrait frame. The card is designed at this size and scaled. */
export const CARD_W = 1080;
export const CARD_H = 1350;

/** Where the route sits inside the card, in card units. */
export const MAP = { x: 72, y: 220, w: CARD_W - 144, h: 620 } as const;

export type CardInput = {
  title: string;
  /** Formatted for the rider's units and language by the caller. */
  distance: string;
  duration: string;
  /** Degrees, or null when the phone never calibrated. */
  leanDeg: number | null;
  /** How many rode it. One means solo, and the card says so. */
  riders: number;
  /** Already formatted; the card never parses a date. */
  date: string;
  route: CardPoint[];
};

export type Card = {
  /** An SVG path `d`, or null when the ride recorded no usable track. */
  path: string | null;
  /** Label/value pairs, in the order they are drawn. */
  stats: { label: string; value: string }[];
  title: string;
  date: string;
};

/**
 * Projects a track into the card's map box.
 *
 * Equirectangular with a cosine correction on longitude, which over the
 * hundred kilometres a day ride covers is indistinguishable from anything
 * more careful — and unlike a real projection it has no edge cases at the
 * date line that a Turkish ride will never reach anyway.
 *
 * The aspect ratio is preserved: a ride up and down the same road has to look
 * like a line, not like a box filled corner to corner.
 */
export function routePath(points: CardPoint[]): string | null {
  const usable = points.filter(
    (p) => Number.isFinite(p.lat) && Number.isFinite(p.lng),
  );
  if (usable.length < 2) {
    return null;
  }

  const lats = usable.map((p) => p.lat);
  const lngs = usable.map((p) => p.lng);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);

  // Longitude degrees are shorter than latitude degrees everywhere but the
  // equator. Without this a ride along the Bosphorus comes out stretched.
  const squash = Math.cos(((minLat + maxLat) / 2) * (Math.PI / 180));
  const spanX = Math.max((maxLng - minLng) * squash, 1e-9);
  const spanY = Math.max(maxLat - minLat, 1e-9);
  const scale = Math.min(MAP.w / spanX, MAP.h / spanY);
  // Centre whatever is left over, so a north-south ride sits in the middle
  // rather than hugging the left edge.
  const padX = (MAP.w - spanX * scale) / 2;
  const padY = (MAP.h - spanY * scale) / 2;

  const parts: string[] = [];
  for (const p of usable) {
    const x = MAP.x + padX + (p.lng - minLng) * squash * scale;
    // SVG y grows downwards and latitude grows northwards.
    const y = MAP.y + padY + (maxLat - p.lat) * scale;
    parts.push(`${parts.length === 0 ? 'M' : 'L'}${round(x)} ${round(y)}`);
  }
  return parts.join(' ');
}

function round(v: number): string {
  return (Math.round(v * 10) / 10).toString();
}

/**
 * Thins a track down to something an SVG path can carry.
 *
 * A two-hour ride at two hertz is fourteen thousand points, which makes a
 * path string longer than the image it draws and a card that takes a visible
 * moment to rasterise. Every nth point is enough at this size — the card is
 * 936 units wide, so anything under a pixel apart is invisible anyway.
 *
 * The last point is always kept: a route that stops short of where the rider
 * actually finished is the one thing somebody will notice.
 *
 * ponytail: every nth rather than Douglas-Peucker. Simplification that
 * preserves shape properly is thirty lines and the difference is not visible
 * at 1080 pixels. If the card ever gets bigger, swap this one function.
 */
export function thin(points: CardPoint[], max = 600): CardPoint[] {
  if (points.length <= max) {
    return points;
  }
  const step = Math.ceil(points.length / max);
  const out: CardPoint[] = [];
  for (let i = 0; i < points.length; i += step) {
    out.push(points[i]);
  }
  const last = points[points.length - 1];
  if (out[out.length - 1] !== last) {
    out.push(last);
  }
  return out;
}

/**
 * Builds the card.
 *
 * `labels` comes from i18n rather than from here: the card is the one piece
 * of this app that leaves the phone and gets read by strangers, so it has to
 * be in the rider's language, not in English because a layout module happened
 * to be written that way.
 */
export function buildCard(
  input: CardInput,
  labels: { distance: string; duration: string; lean: string; riders: string; solo: string },
): Card {
  const stats: { label: string; value: string }[] = [
    { label: labels.distance, value: input.distance },
    { label: labels.duration, value: input.duration },
  ];
  // A lean angle nobody calibrated for is a number that is not true, and the
  // card is the last place to put one: it is the version strangers see.
  if (input.leanDeg != null && input.leanDeg > 0) {
    stats.push({ label: labels.lean, value: `${Math.round(input.leanDeg)}°` });
  }
  stats.push({
    label: labels.riders,
    value: input.riders > 1 ? String(input.riders) : labels.solo,
  });

  return {
    path: routePath(thin(input.route)),
    stats,
    title: input.title,
    date: input.date,
  };
}

/**
 * A filename somebody will see in their share sheet and in their downloads.
 * ASCII and dashes, because a Turkish ride title with a slash in it is a file
 * that never gets written.
 */
export function cardFilename(title: string, date: string): string {
  const slug = title
    .toLocaleLowerCase('tr')
    .replace(/[ğ]/g, 'g')
    .replace(/[ü]/g, 'u')
    .replace(/[ş]/g, 's')
    .replace(/[ı]/g, 'i')
    .replace(/[ö]/g, 'o')
    .replace(/[ç]/g, 'c')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return `${slug || 'ride'}-${date.replace(/[^0-9]/g, '').slice(0, 8)}.png`;
}
