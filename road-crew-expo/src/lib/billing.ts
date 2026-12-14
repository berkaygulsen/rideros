import { Platform } from 'react-native';

import { syncBilling } from './api';
import { env } from './env';
import { requireToken } from './session';

/**
 * RevenueCat, the store side.
 *
 * The app user id given to RevenueCat is our own user id, which is what lets
 * the webhook credit the right rider. Nothing here decides what is unlocked:
 * the server does that, and the app only asks it to re-check after a purchase.
 *
 * The SDK is loaded lazily because it is native code: Expo Go has none of it,
 * and the rest of the app should still run there.
 */

export type Package = {
  id: string;
  /** "$rc_annual", "$rc_monthly" — RevenueCat's package identifier. */
  kind: string;
  priceString: string;
  /** Present when the store offers an introductory free period. */
  trialDays: number | null;
};

type PurchasesModule = typeof import('react-native-purchases');

function apiKey(): string {
  return Platform.OS === 'ios' ? env.revenueCatIosKey : env.revenueCatAndroidKey;
}

export function isBillingAvailable(): boolean {
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') {
    return false;
  }
  return apiKey() !== '' && loadPurchases() != null;
}

function loadPurchases(): PurchasesModule | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('react-native-purchases') as PurchasesModule;
  } catch {
    return null; // Expo Go, or web
  }
}

let configuredFor: string | null = null;

/**
 * Points the SDK at this rider. Safe to call repeatedly; it reconfigures only
 * when the signed-in user changes, which is what a sign-out and back in does.
 */
export async function configureBilling(userId: string): Promise<void> {
  const purchases = loadPurchases();
  const key = apiKey();
  if (!purchases || !key || configuredFor === userId) {
    return;
  }
  try {
    await purchases.default.configure({ apiKey: key, appUserID: userId });
    configuredFor = userId;
  } catch (error) {
    console.warn('billing configure failed', error);
  }
}

/** Forgets the rider on sign-out, so the next one does not inherit anything. */
export async function resetBilling(): Promise<void> {
  const purchases = loadPurchases();
  configuredFor = null;
  try {
    await purchases?.default.logOut();
  } catch {
    // Nothing to log out of, which is fine.
  }
}

export async function listPackages(): Promise<Package[]> {
  const purchases = loadPurchases();
  if (!purchases) {
    return [];
  }
  const offerings = await purchases.default.getOfferings();
  const current = offerings.current;
  if (!current) {
    return [];
  }
  return current.availablePackages.map((pkg) => ({
    id: pkg.identifier,
    kind: pkg.packageType,
    priceString: pkg.product.priceString,
    trialDays: trialDaysOf(pkg.product.introPrice),
  }));
}

type IntroPrice = { periodUnit?: string; periodNumberOfUnits?: number; price?: number } | null;

/** The store describes a free trial as an intro price of zero. */
function trialDaysOf(intro: IntroPrice): number | null {
  if (!intro || (intro.price ?? 0) > 0 || !intro.periodNumberOfUnits) {
    return null;
  }
  const units = intro.periodNumberOfUnits;
  switch (intro.periodUnit) {
    case 'DAY':
      return units;
    case 'WEEK':
      return units * 7;
    case 'MONTH':
      return units * 30;
    case 'YEAR':
      return units * 365;
    default:
      return null;
  }
}

export class PurchaseCancelled extends Error {
  constructor() {
    super('purchase cancelled');
    this.name = 'PurchaseCancelled';
  }
}

/**
 * Buys a package and waits for the server to agree. The SDK knowing about the
 * entitlement is not enough: every gate is enforced server-side, so the unlock
 * is only real once our own API has re-read it.
 */
export async function purchase(packageId: string): Promise<boolean> {
  const purchases = loadPurchases();
  if (!purchases) {
    return false;
  }
  const offerings = await purchases.default.getOfferings();
  const pkg = offerings.current?.availablePackages.find((p) => p.identifier === packageId);
  if (!pkg) {
    return false;
  }
  try {
    await purchases.default.purchasePackage(pkg);
  } catch (error) {
    if ((error as { userCancelled?: boolean }).userCancelled) {
      throw new PurchaseCancelled();
    }
    throw error;
  }
  return syncWithServer();
}

/** For a rider who reinstalled, or bought on their other device. */
export async function restore(): Promise<boolean> {
  const purchases = loadPurchases();
  if (!purchases) {
    return false;
  }
  await purchases.default.restorePurchases();
  return syncWithServer();
}

async function syncWithServer(): Promise<boolean> {
  const state = await syncBilling(await requireToken());
  return state.pro;
}
