import { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { useTranslation } from 'react-i18next';
import Svg, { Circle, Path, Rect, Text as SvgText } from 'react-native-svg';

import { buildCard, CARD_H, CARD_W, cardFilename, type CardInput } from '@/lib/ridecard';
import { colors, fonts, radius, space, type } from '@/theme/tokens';

/**
 * The thing Berk puts on Instagram on Sunday evening.
 *
 * Drawn rather than screenshotted. react-native-svg is already a dependency
 * and its `<Svg>` can rasterise itself through `toDataURL`, so the card needs
 * no `react-native-view-shot`, no config plugin and no dev-client rebuild —
 * and a route drawn as a path is sharper than a map screenshot, weighs a few
 * kilobytes, carries our own colours, and involves redistributing nobody's
 * map tiles.
 *
 * What is on it: the shape of the road, the distance, the time, the biggest
 * lean of the day, and how many rode it. What is not on it, and will not be:
 * top speed, average speed, a lap time, a position in any table.
 *
 * ponytail: the preview is laid out at PREVIEW_W points and asked to
 * rasterise at 1080×1350, which react-native-svg supports through the width
 * and height options on toDataURL. If a platform ever ignores them the card
 * still shares, just at the preview's own pixel size — a smaller image rather
 * than a broken one, which is the right way for this to fail.
 */

/** Wide enough to read on a phone, small enough to sit above a button. */
const PREVIEW_W = 320;
const PREVIEW_H = (PREVIEW_W * CARD_H) / CARD_W;

type RideCardProps = {
  input: CardInput;
  onError: (key: string | null) => void;
};

export function RideCard({ input, onError }: RideCardProps) {
  const { t } = useTranslation();
  const svg = useRef<Svg>(null);
  const [busy, setBusy] = useState(false);

  const card = buildCard(input, {
    distance: t('card.distance'),
    duration: t('card.duration'),
    lean: t('card.lean'),
    riders: t('card.riders'),
    solo: t('card.solo'),
  });

  const share = () => {
    const node = svg.current;
    if (!node || busy) {
      return;
    }
    setBusy(true);
    onError(null);
    node.toDataURL(
      (base64) => {
        void (async () => {
          try {
            if (!(await Sharing.isAvailableAsync())) {
              onError('errors.generic');
              return;
            }
            // The share sheet hands over a file, not a string. Cache rather
            // than documents: this is a copy the rider re-makes, not a record.
            const uri = `${FileSystem.cacheDirectory ?? ''}${cardFilename(input.title, input.date)}`;
            await FileSystem.writeAsStringAsync(uri, base64, {
              encoding: FileSystem.EncodingType.Base64,
            });
            await Sharing.shareAsync(uri, {
              mimeType: 'image/png',
              UTI: 'public.png',
              dialogTitle: input.title,
            });
          } catch {
            onError('errors.generic');
          } finally {
            setBusy(false);
          }
        })();
      },
      { width: CARD_W, height: CARD_H },
    );
  };

  // Stats are laid out on a row across the bottom, evenly: two, three or four
  // of them depending on what the ride actually recorded.
  const slot = CARD_W / card.stats.length;

  return (
    <View style={styles.wrap}>
      <View style={styles.frame}>
        <Svg
          ref={svg}
          width={PREVIEW_W}
          height={PREVIEW_H}
          viewBox={`0 0 ${CARD_W} ${CARD_H}`}
        >
          <Rect x={0} y={0} width={CARD_W} height={CARD_H} fill={colors.bg} />
          <Rect x={0} y={0} width={CARD_W} height={8} fill={colors.accent} />

          <SvgText
            x={72}
            y={128}
            fill={colors.text}
            fontSize={64}
            fontFamily={fonts.sansBold}
          >
            {card.title}
          </SvgText>
          <SvgText
            x={72}
            y={178}
            fill={colors.muted}
            fontSize={30}
            fontFamily={fonts.mono}
            letterSpacing={3}
          >
            {card.date.toLocaleUpperCase('tr')}
          </SvgText>

          {card.path ? (
            <>
              <Path
                d={card.path}
                stroke={colors.accent}
                strokeWidth={9}
                strokeLinecap="round"
                strokeLinejoin="round"
                fill="none"
              />
              {/* Where it started. One dot, so the shape reads as a journey
                  rather than as a squiggle. */}
              <Circle
                cx={Number(card.path.slice(1).split(' ')[0])}
                cy={Number(card.path.slice(1).split(' ')[1])}
                r={14}
                fill={colors.text}
              />
            </>
          ) : (
            <SvgText
              x={CARD_W / 2}
              y={540}
              fill={colors.border}
              fontSize={34}
              fontFamily={fonts.mono}
              textAnchor="middle"
            >
              {t('card.noRoute')}
            </SvgText>
          )}

          <Rect x={72} y={904} width={CARD_W - 144} height={2} fill={colors.border} />

          {card.stats.map((stat, i) => (
            <SvgText
              key={stat.label}
              x={72 + i * ((CARD_W - 144) / card.stats.length)}
              y={1000}
              fill={colors.muted}
              fontSize={24}
              fontFamily={fonts.monoMedium}
              letterSpacing={2}
            >
              {stat.label}
            </SvgText>
          ))}
          {card.stats.map((stat, i) => (
            <SvgText
              key={`${stat.label}-v`}
              x={72 + i * ((CARD_W - 144) / card.stats.length)}
              y={1072}
              fill={colors.text}
              fontSize={Math.min(56, Math.round(slot / Math.max(4, stat.value.length)) * 4)}
              fontFamily={fonts.monoMedium}
            >
              {stat.value}
            </SvgText>
          ))}

          <SvgText
            x={72}
            y={1258}
            fill={colors.accent}
            fontSize={30}
            fontFamily={fonts.sansBold}
            letterSpacing={4}
          >
            RIDER OS
          </SvgText>
        </Svg>
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityState={{ busy }}
        disabled={busy}
        onPress={share}
        style={({ pressed }) => [styles.cta, pressed && styles.ctaPressed, busy && styles.ctaBusy]}
      >
        <Text style={styles.ctaLabel}>{t(busy ? 'card.preparing' : 'card.share')}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    gap: space.md,
  },
  frame: {
    borderRadius: radius.lg,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: colors.border,
  },
  cta: {
    alignSelf: 'stretch',
    minHeight: 56,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    backgroundColor: colors.accent,
  },
  ctaPressed: {
    backgroundColor: colors.accentPressed,
  },
  ctaBusy: {
    backgroundColor: colors.disabled,
  },
  ctaLabel: {
    color: colors.bg,
    fontFamily: fonts.sansBold,
    fontSize: type.body,
  },
});
