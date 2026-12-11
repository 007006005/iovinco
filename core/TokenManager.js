// TokenManager.js — VERSIONE PRIVACY + RIUTILIZZO TOKEN ROUND-ROBIN
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { logger } from "../utils/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const tokensFilePath = path.join(__dirname, "../data/tokens.json");

const VERIFY_WITH_FACEBOOK = false;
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
    this.tokens = [];
    this.valid = [];
    this.ut = {};
    this._rrCursor = 0;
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
      for (const token of this.tokens) {
        const result = await verifyToken(token);
        if (result) {
          valid.push(result);
          validCount++;
        }
      }
      this.valid = valid;
    }
    this._rrCursor = 0;
    logger.info(
      `TokenManager: ${validCount} token validi (verificati in locale)`
    );
    if (typeof callback === "function") callback(validCount);
  }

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

  releaseToken(index, cb) {
    if (typeof index === "number" && index >= 0 && this.ut[index]) {
      if ((this.ut[index].count || 1) > 1) {
        this.ut[index].count -= 1;
      } else {
        delete this.ut[index];
      }
    }
    if (typeof cb === "function") cb();
  }

  clearTokenUsage() {
    this.ut = {};
    this._rrCursor = 0;
  }

  requestLogin(_tokenIdx, cb) {
    if (typeof cb === "function") cb(null);
  }

  buyMassBoost(_tokenIdx, cb) {
    if (typeof cb === "function") cb(null);
  }

  setMassBoostExpire(_tokenIdx, cb) {
    if (typeof cb === "function") cb(null);
  }

  changeSkin(_tokenIdx, _skinName, cb) {
    if (typeof cb === "function") cb(null);
  }
}

async function verifyToken(token) {
  try {
    const res = await fetch(
      "https://graph.facebook.com/me?access_token=" + encodeURIComponent(token)
    );
    const j = await res.json();
    if (j && j.error) return null;
    if (j && j.id) return { id: j.id, name: j.name || "token", token };
    return null;
  } catch {
    logger.warn(
      "TokenManager: Facebook non raggiungibile — token considerato valido senza verifica"
    );
    return { id: "", name: "token", token };
  }
}
