import { ApiError } from './api';

export function rideErrorKey(error: unknown): string {
  if (error instanceof TypeError) {
    return 'voice.errors.network';
  }
  if (!(error instanceof ApiError)) {
    return 'voice.errors.generic';
  }

  const message = error.message.toLowerCase();

  if (error.code === 'unauthorized') {
    return 'voice.errors.unauthorized';
  }
  if (error.code === 'forbidden') {
    if (message.includes('kicked')) {
      return 'voice.errors.kicked';
    }
    if (message.includes('owner')) {
      return 'voice.errors.ownerOnly';
    }
    return 'voice.errors.notMember';
  }
  if (error.code === 'conflict') {
    if (message.includes('not live')) {
      return 'voice.errors.notLive';
    }
    if (message.includes('full')) {
      return 'voice.errors.full';
    }
    if (message.includes('closed')) {
      return 'voice.errors.closed';
    }
    if (message.includes('cannot be started')) {
      return 'voice.errors.cannotStart';
    }
    return 'voice.errors.conflict';
  }
  if (error.code === 'not_found') {
    return 'voice.errors.notFound';
  }
  if (error.code === 'not_ready') {
    return 'voice.errors.notReady';
  }

  return 'voice.errors.generic';
}
