/**
 * MediaSession integration (US-14): lock-screen / hardware media keys and
 * notification metadata. Owns handler registration and playbackState mapping;
 * AudioQueue supplies action handlers and a lazy metadata builder.
 */

const MEDIA_SESSION_ACTIONS = ['play', 'pause', 'previoustrack', 'nexttrack', 'stop'];

export function getMediaSession() {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return null;
  return navigator.mediaSession || null;
}

export function mapQueueStatusToPlaybackState(status) {
  if (status === 'playing') return 'playing';
  if (status === 'paused' || status === 'loading') return 'paused';
  return 'none';
}

export class MediaSessionController {
  /**
   * @param {Object<string, Function>} handlers keyed by MediaSession action
   *   ('play' | 'pause' | 'previoustrack' | 'nexttrack' | 'stop').
   */
  constructor(handlers = {}) {
    this.handlers = handlers;
    this.active = false;
  }

  register() {
    const ms = getMediaSession();
    if (!ms) return;
    this.active = true;
    if (typeof ms.setActionHandler !== 'function') return;

    for (const action of MEDIA_SESSION_ACTIONS) {
      const handler = this.handlers[action];
      if (typeof handler !== 'function') continue;
      try {
        ms.setActionHandler(action, handler);
      } catch {
        // Ignore unsupported action handlers on older browsers
      }
    }
  }

  clear() {
    this.active = false;
    const ms = getMediaSession();
    if (!ms) return;
    for (const action of MEDIA_SESSION_ACTIONS) {
      try {
        ms.setActionHandler?.(action, null);
      } catch {
        // Ignore
      }
    }
    try {
      ms.playbackState = 'none';
    } catch {
      // Ignore
    }
    try {
      ms.metadata = null;
    } catch {
      // Ignore
    }
  }

  /**
   * @param {string} status AudioQueue status
   * @param {() => ({ title: string, artist: string, album: string } | null)} getMetadata
   */
  update(status, getMetadata) {
    const ms = getMediaSession();
    if (!ms) return;

    if (status === 'idle' || status === 'stale') {
      this.clear();
      return;
    }

    const mappedState = mapQueueStatusToPlaybackState(status);

    if ((status === 'playing' || status === 'paused' || status === 'loading') && !this.active) {
      this.register();
    }

    try {
      ms.playbackState = mappedState;
    } catch {
      // Ignore
    }

    if (typeof MediaMetadata === 'function' && mappedState !== 'none') {
      const meta = typeof getMetadata === 'function' ? getMetadata() : null;
      if (meta) {
        try {
          ms.metadata = new MediaMetadata(meta);
        } catch {
          // Ignore
        }
      }
    }
  }
}
