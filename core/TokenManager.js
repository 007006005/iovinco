// TokenManager.js — VERSIONE PRIVACY + PROXY ROTATOR
// ---------------------------------------------------------------------
// I token vengono letti e gestiti SOLO in locale.
// Nessuna connessione a svr99.xevbots.com o ad altri server esterni:
// la lista dei token non esce mai dal tuo computer.
// Se VERIFY_WITH_FACEBOOK è true, la verifica verso Facebook può usare
// proxyRotator quando proxySettings.enableProxy è attivo.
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
    this.ut = {}; // indice -> nome account (in uso)
    this.load();
  }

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

  getNextProxy() {
    if (!config?.proxySettings?.enableProxy) {
      return null;
    }
    return proxyRotator.next();
  }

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
    logger.info(
      `TokenManager: ${validCount} token validi su ${this.tokens.length}`
    );
    if (typeof callback === "function") callback(validCount);
  }

  t() {
    for (let i = 0; i < this.valid.length; i++) {
      if (!this.ut[i]) {
        this.ut[i] = { name: this.valid[i].name };
        return i;
      }
    }
    return -1;
  }

  releaseToken(index) {
    delete this.ut[index];
  }

  clearTokenUsage() {
    this.ut = {};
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
