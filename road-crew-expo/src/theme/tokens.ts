export const colors = {
  bg: '#0B0D10',
  surface: '#14181F',
  surfaceRaised: '#1C222C',
  text: '#F4F6F8',
  muted: '#9AA3B2',
  accent: '#FF6A00',
  accentPressed: '#E05D00',
  danger: '#FF3B30',
  success: '#3DDC97',
  border: '#2A3140',
  disabled: '#3A4252',
} as const;

export const space = {
  xs: 4,
  sm: 8,
  md: 16,
  lg: 24,
  xl: 32,
  xxl: 48,
} as const;

export const radius = {
  sm: 8,
  md: 12,
  lg: 16,
  pill: 999,
} as const;

/**
 * Space Grotesk carries the interface. IBM Plex Mono carries anything read as a
 * figure — join codes, distances, speeds, clocks — because fixed-width digits
 * stop a number jittering sideways every time it ticks over, which is the
 * difference between glanceable and unreadable at 90 km/h.
 */
export const fonts = {
  sans: 'SpaceGrotesk_400Regular',
  sansMedium: 'SpaceGrotesk_500Medium',
  sansBold: 'SpaceGrotesk_700Bold',
  mono: 'IBMPlexMono_400Regular',
  monoMedium: 'IBMPlexMono_500Medium',
} as const;

export const type = {
  display: 32,
  title: 24,
  body: 18,
  caption: 14,
} as const;

/** Glove-friendly minimum tap target. */
export const hitTarget = 56;
