/**
 * Lightweight SPA route watcher (US-11): monitors popstate, hashchange,
 * YouTube's yt-navigate-finish, and periodic URL checks while the HUD is mounted.
 */
export class SpaRouteWatcher {
  constructor({ onRouteChange, getHref = () => window.location?.href || '', pollMs = 500 } = {}) {
    this.onRouteChange = onRouteChange;
    this.getHref = getHref;
    this.pollMs = pollMs;
    this.active = false;
    this.lastHref = '';
    this.timer = null;
    this._boundCheck = () => this.check();
  }

  start() {
    this.lastHref = this.getHref();
    if (this.active) return;
    this.active = true;

    try {
      window.addEventListener?.('popstate', this._boundCheck);
      window.addEventListener?.('hashchange', this._boundCheck);
      window.addEventListener?.('yt-navigate-finish', this._boundCheck);
      document.addEventListener?.('yt-navigate-finish', this._boundCheck);
    } catch {
      // Ignore in non-DOM environments
    }

    if (this.pollMs > 0) {
      this.timer = setInterval(this._boundCheck, this.pollMs);
    }
  }

  syncCurrentUrl() {
    this.lastHref = this.getHref();
  }

  check() {
    if (!this.active) return false;
    const current = this.getHref();
    if (current && this.lastHref && current !== this.lastHref) {
      const prev = this.lastHref;
      this.lastHref = current;
      this.onRouteChange?.(current, prev);
      return true;
    }
    if (current && !this.lastHref) {
      this.lastHref = current;
    }
    return false;
  }

  stop() {
    if (!this.active) return;
    this.active = false;
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    try {
      window.removeEventListener?.('popstate', this._boundCheck);
      window.removeEventListener?.('hashchange', this._boundCheck);
      window.removeEventListener?.('yt-navigate-finish', this._boundCheck);
      document.removeEventListener?.('yt-navigate-finish', this._boundCheck);
    } catch {
      // Ignore
    }
  }
}
