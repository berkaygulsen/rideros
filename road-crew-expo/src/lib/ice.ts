/**
 * The Emergency Card: the screen a stranger reads off a phone lying beside a
 * motorcycle.
 *
 * Every field on it is health data — kan grubu, alerji, kullanılan ilaç —
 * which under KVKK art. 6 is özel nitelikli kişisel veri and needs explicit
 * consent, extra safeguards and a good reason before anyone stores it
 * anywhere. So the decision here is to not store it anywhere: this card lives
 * in the phone's keychain and never crosses the network. Not to our server,
 * not in an SOS payload, not to the group, not to a club.
 *
 * That is not a compromise, it is the shape of the problem. The one moment
 * this data matters is a passer-by, an ambulance crew or a police officer
 * standing over the rider with the rider's own phone in front of them. That
 * needs a screen, not a server. Everything a server would add — sync to a
 * second phone, recovery after a lost handset — is a convenience, and it is
 * not worth putting a rider's medication list in a database to get it.
 *
 * What is on the server is the emergency contact list, in
 * internal/safety: names and numbers, ordinary personal data, and there only
 * because the escalation ladder runs there and cannot ring somebody it has
 * never heard of. It is returned to nobody but its owner.
 *
 * ponytail: the card opens from the crash screen, which foregrounds itself
 * when the countdown starts, and from the account tab. It does NOT open from
 * a locked phone: that needs an iOS Lock Screen widget or an Android quick
 * settings tile, both of them native code and an App Store review, and
 * neither is a thing to bolt on at the end of a phase. Deferred openly rather
 * than half-done — see the report. What works today is the path that matters
 * most: a crash foregrounds the app, and the card is one large button away.
 */
import * as SecureStore from 'expo-secure-store';

const KEY = 'rider-os.ice';

const options: SecureStore.SecureStoreOptions = {
  // The card has to be readable on a phone that has been locked since the
  // rider set off, which is every crash.
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK,
};

/**
 * Blood groups as they are written on a Turkish kan grubu kartı. Kept as a
 * closed list because a free-text field here produces "0 rh+", "O Rh Pozitif"
 * and "sıfır pozitif", and a paramedic reading a phone screen in the rain
 * needs one of eight things.
 */
export const BLOOD_TYPES = [
  '0 Rh+',
  '0 Rh-',
  'A Rh+',
  'A Rh-',
  'B Rh+',
  'B Rh-',
  'AB Rh+',
  'AB Rh-',
] as const;

export type BloodType = (typeof BLOOD_TYPES)[number];

export type IceCard = {
  bloodType: BloodType | null;
  /** Free text: "penisilin, arı sokması". */
  allergies: string;
  /** Free text: "kan sulandırıcı". Written as taken, not as prescribed. */
  medications: string;
  /** Anything else a first responder should know. */
  notes: string;
  insurer: string;
  policyNumber: string;
  /**
   * The one line every motorcyclist wants on this card, and the reason a
   * card like this exists at all: a well-meaning passer-by pulling a helmet
   * off someone with a neck injury.
   *
   * Default true, because it is the right answer for nearly everybody and
   * because a rider who never opens this screen should still have it shown.
   */
  keepHelmetOn: boolean;
};

export const EMPTY_CARD: IceCard = {
  bloodType: null,
  allergies: '',
  medications: '',
  notes: '',
  insurer: '',
  policyNumber: '',
  keepHelmetOn: true,
};

let cache: IceCard = EMPTY_CARD;
let loaded = false;

/**
 * The card as it stands, synchronously.
 *
 * Synchronous because the one caller that cannot wait is the crash screen,
 * which appears while a phone is on tarmac. Before loadIce has finished this
 * is the empty card, which still carries the helmet line.
 */
export function iceCard(): IceCard {
  return cache;
}

/** True once the rider has put anything on it. Drives the prompt to fill it. */
export function hasIceCard(card: IceCard = cache): boolean {
  return (
    card.bloodType != null ||
    card.allergies.trim() !== '' ||
    card.medications.trim() !== '' ||
    card.notes.trim() !== '' ||
    card.policyNumber.trim() !== ''
  );
}

export async function loadIce(): Promise<IceCard> {
  if (loaded) {
    return cache;
  }
  try {
    const raw = await SecureStore.getItemAsync(KEY, options);
    if (raw) {
      // Spread over the defaults so a build that adds a field reads the
      // stored ones rather than starting from undefined.
      cache = { ...EMPTY_CARD, ...(JSON.parse(raw) as Partial<IceCard>) };
    }
  } catch {
    // An unreadable card is an empty card. Nothing here is worth an error
    // screen, and the helmet line survives either way.
  }
  loaded = true;
  return cache;
}

export async function saveIce(card: IceCard): Promise<IceCard> {
  cache = card;
  loaded = true;
  try {
    await SecureStore.setItemAsync(KEY, JSON.stringify(card), options);
  } catch {
    // It holds for this session. Better than refusing the edit.
  }
  return cache;
}

/** Wipes it. Offered on the card's own screen, because it should be. */
export async function clearIce(): Promise<void> {
  cache = EMPTY_CARD;
  loaded = true;
  try {
    await SecureStore.deleteItemAsync(KEY, options);
  } catch {
    // Nothing stored.
  }
}
