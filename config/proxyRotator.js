/**
 * @typedef {'http' | 'https' | 'socks4' | 'socks5'} ProxyProtocol
 * @typedef {'round-robin' | 'random'} RotationMode
 *
 * @typedef {Object} ProxySettings 
 * @property {ProxyProtocol} [protocol='http']
 * @property {boolean} [enableProxy=true]
 * @property {RotationMode} [rotationMode='round-robin']
 */

/**
 * Normalizza una stringa proxy aggiungendo il protocollo se mancante.
 * @param {string} rawProxy
 * @param {ProxyProtocol} protocol
 * @returns {string}
 */
function normalizeProxyUrl(rawProxy, protocol = "http") {
  const trimmed = String(rawProxy || "").trim();
  if (!trimmed) {
    throw new Error("Proxy non valido: stringa vuota.");
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) {
    return trimmed;
  }
  return `${protocol}://${trimmed}`;
}

export class ProxyRotator {
  /**
   * @param {string[]} proxies - Lista dei proxy (non viene mai mutata).
   * @param {ProxySettings} [proxySettings]
   */
  constructor(proxies = [], proxySettings = {}) {
    if (!Array.isArray(proxies)) {
      throw new TypeError("Il parametro 'proxies' deve essere un array.");
    }

    this.settings = {
      protocol: proxySettings.protocol ?? "http",
      enableProxy: proxySettings.enableProxy ?? true,
      rotationMode: proxySettings.rotationMode ?? "round-robin",
    };

    // Snapshot immutabile in lettura: non usiamo mai shift/push/pop/splice
    this._pool = Object.freeze(
      proxies.map((p) => normalizeProxyUrl(p, this.settings.protocol))
    );
    this._cursor = 0;
  }

  /**
   * Restituisce il numero totale di proxy configurati.
   * @returns {number}
   */
  get size() {
    return this._pool.length;
  }

  /**
   * Restituisce una copia superficiale della lista normalizzata senza alterarla.
   * @returns {string[]}
   */
  getAll() {
    return [...this._pool];
  }

  /**
   * Azzera il cursore round-robin.
   */
  reset() {
    this._cursor = 0;
  }

  /**
   * Aggiorna le impostazioni a runtime.
   * Se cambia il protocollo, rinormalizza il pool esistente senza mutare l'originale.
   * @param {Partial<ProxySettings>} nextSettings
   */
  updateSettings(nextSettings = {}) {
    const prevProtocol = this.settings.protocol;
    this.settings = {
      ...this.settings,
      ...nextSettings,
    };

    if (nextSettings.protocol && nextSettings.protocol !== prevProtocol) {
      this._pool = Object.freeze(
        this._pool.map((url) => {
          const withoutScheme = url.replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//, "");
          return `${this.settings.protocol}://${withoutScheme}`;
        })
      );
    }
  }

  /**
   * Restituisce il prossimo proxy disponibile senza consumare o modificare la lista.
   * Restituisce null se `enableProxy` è false o se la lista è vuota.
   * @returns {string | null}
   */
  next() {
    if (!this.settings.enableProxy || this._pool.length === 0) {
      return null;
    }

    if (this.settings.rotationMode === "random") {
      const randomIndex = Math.floor(Math.random() * this._pool.length);
      return this._pool[randomIndex];
    }

    // Rotazione round-robin non distruttiva tramite modulo (%)
    const current = this._pool[this._cursor];
    this._cursor = (this._cursor + 1) % this._pool.length;
    return current;
  }

  /**
   * Permette di iterare all'infinito con `for..of` o `rotator.cycle(count)`.
   * @param {number} [count] - Numero opzionale di estrazioni; se omesso, cicla all'infinito.
   * @returns {Generator<string | null, void, unknown>}
   */
  *cycle(count) {
    if (typeof count === "number") {
      for (let i = 0; i < count; i++) {
        yield this.next();
      }
      return;
    }

    while (true) {
      yield this.next();
    }
  }
}
