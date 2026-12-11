// TokenManager.js — VERSIONE PRIVACY + PROXY ROTATOR + TOKEN PER TUTTI I BOT
// ---------------------------------------------------------------------
// I token vengono letti e gestiti SOLO in locale.
// Nessuna connessione a svr99.xevbots.com o ad altri server esterni:
// la lista dei token non esce mai dal tuo computer.
// ---------------------------------------------------------------------
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { config, proxyRotator } from "../config/index.js";
import { logger } from "../utils/index.js";

let UndiciProxyAgent = null;
try {
  const undici = await import("undici");
  UndiciProxyAgent = undici.ProxyAgent || null;
} catch {
  UndiciProxyAgent = null;
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const tokensFilePath = path.join(__dirname, "../data/tokens.json");

// Se true, i token vengono verificati chiamando il loro stesso provider
// (Facebook) solo per sapere se sono ancora validi. Nessun server di
// gioco o servizio di terze parti riceve i token. Metti false per non
// inviare i token neanche a Facebook (tutti i token letti vengono
// considerati validi).
const VERIFY_WITH_FACEBOOK = false;

// Se true, quando tutti i token sono già in uso (o i bot sono più dei token),
// t() assegna comunque un token valido a rotazione invece di restituire -1.
const REUSE_TOKENS_WHEN_EXHAUSTED = true;

function normalizeTokens(raw) {
  if (Array.isArray(raw)) {
    return raw
      .map((t) => (typeof t === "string" ? t : t && t.token ? t.token : ""))
      .filter((t) => typeof t === "string" && t.trim() !== "");
  }
  if (typeof raw === "string") {
    return raw.trim() ? [raw.trim()] : [];
  }
  if (raw && typeof raw === "object") {
    return normalizeTokens(raw.tokens || raw.token || []);
  }
  return [];
}

export default class TokenManager {
  constructor() {
    this.tokens = []; // lista completa letta dal file
    this.valid = []; // token validi, solo in memoria
    this.ut = {}; // indice -> { name, count } (in uso)
    this._rrCursor = 0; // cursore per rotazione quando si riutilizzano i token
    this.load();
  }

  // Legge la lista locale dei token. I token restano in memoria.
  load() {
    try {
      const raw = JSON.parse(fs.readFileSync(tokensFilePath, "utf-8"));
      this.tokens = normalizeTokens(raw);
      logger.info(
        `TokenManager: ${this.tokens.length} token letto/i (solo locale)`
      );
    } catch {
      this.tokens = [];
      logger.warn("TokenManager: nessun file token valido trovato");
    }
  }

  // Restituisce il prossimo proxy dal rotator se abilitato, altrimenti null.
  getNextProxy() {
    if (!config?.proxySettings?.enableProxy) {
      return null;
    }
    return proxyRotator.next();
  }

  // Verifica i token senza inviare nulla a server di gioco.
  async checkTokens(callback) {
    let validCount = 0;
    if (!VERIFY_WITH_FACEBOOK) {
      this.valid = this.tokens.map((token, i) => ({
        id: String(i),
        name: "token-" + i,
        token,
      }));
      validCount = this.valid.length;
    } else {
      const valid = [];
      for (let i = 0; i < this.tokens.length; i++) {
        const token = this.tokens[i];
        const proxyUrl = this.getNextProxy();
        const result = await verifyToken(token, proxyUrl, i);
        if (result) {
          valid.push(result);
          validCount++;
        }
      }
      this.valid = valid;
    }
    this._rrCursor = 0;
    logger.info(
      `TokenManager: ${validCount} token validi su ${this.tokens.length}`
    );
    if (typeof callback === "function") callback(validCount);
  }

  // Assegna sempre un indice di token valido finché this.valid non è vuoto:
  // prima cerca un token libero, poi (se REUSE_TOKENS_WHEN_EXHAUSTED è true)
  // ruota tra i token validi così ogni bot nasce comunque con un token.
  t() {
    if (!Array.isArray(this.valid) || this.valid.length === 0) {
      return -1;
    }

    for (let i = 0; i < this.valid.length; i++) {
      if (!this.ut[i]) {
        this.ut[i] = { name: this.valid[i].name, count: 1 };
        return i;
      }
    }

    if (!REUSE_TOKENS_WHEN_EXHAUSTED) {
      return -1;
    }

    const idx = this._rrCursor % this.valid.length;
    this._rrCursor = (this._rrCursor + 1) % this.valid.length;
    this.ut[idx] = {
      name: this.valid[idx].name,
      count: (this.ut[idx]?.count || 0) + 1,
    };
    return idx;
  }

  releaseToken(index) {
    if (index === undefined || index === null || index < 0) return;
    if (!this.ut[index]) return;
    if ((this.ut[index].count || 1) > 1) {
      this.ut[index].count -= 1;
    } else {
      delete this.ut[index];
    }
  }

  clearTokenUsage() {
    this.ut = {};
    this._rrCursor = 0;
  }

  requestLogin() {}
  buyMassBoost() {}
  setMassBoostExpire() {}
  changeSkin() {}
}

async function verifyToken(token, proxyUrl = null, index = 0) {
  let dispatcher = null;
  try {
    const fetchOptions = {};
    if (proxyUrl && UndiciProxyAgent) {
      dispatcher = new UndiciProxyAgent(proxyUrl);
      fetchOptions.dispatcher = dispatcher;
    }

    const res = await fetch(
      "https://graph.facebook.com/me?access_token=" + encodeURIComponent(token),
      fetchOptions
    );
    const j = await res.json();

    if (j && j.error) {
      logger.warn(
        `TokenManager: token #${index} non valido (${j.error.message || j.error.code || "errore Facebook"})`
      );
      return null;
    }
    if (j && j.id) {
      return { id: j.id, name: j.name || `token-${index}`, token };
    }
    return null;
  } catch (err) {
    logger.warn(
      `TokenManager: errore verifica token #${index} (${err?.message || "rete non raggiungibile"}) — considerato valido in fallback`
    );
    return { id: "", name: `token-${index}`, token };
  } finally {
    if (dispatcher && typeof dispatcher.close === "function") {
      await dispatcher.close().catch(() => {});
    }
  }
}
