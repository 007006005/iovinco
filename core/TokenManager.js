import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { logger } from "../utils/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const tokensFilePath = path.join(__dirname, "../data/tokens.json");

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
    this.tokens = [];
    this.valid = [];
    this.ut = {};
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
    logger.info(
      `TokenManager: ${validCount} token validi (verificati in locale)`
    );
    if (typeof callback === "function") callback(validCount);
  }

  t() {
    for (let i = 0; i < this.valid.length; i++) {
      if (!this.ut[i]) {
        this.ut[i] = {
          name: this.valid[i].name,
          loggedIn: false,
          boostRequested: false,
        };
        return i;
      }
    }
    return -1;
  }

  releaseToken(index, cb) {
    if (index !== undefined && index !== null) {
      delete this.ut[index];
    }
    if (typeof cb === "function") cb();
  }

  clearTokenUsage() {
    this.ut = {};
  }

  requestLogin(index, cb) {
    const entry = this.ut[index];
    const tokenObj = this.valid[index];
    if (!entry || !tokenObj) return;
    entry.loggedIn = true;
    logger.info(`TokenManager: login locale segnato per ${entry.name}`);
    if (typeof cb === "function" && typeof this.buildLoginBuffer === "function") {
      const buf = this.buildLoginBuffer(tokenObj);
      if (Buffer.isBuffer(buf)) cb(buf);
    }
  }

  buyMassBoost(index, cb) {
    const entry = this.ut[index];
    const tokenObj = this.valid[index];
    if (!entry || !tokenObj) return;
    entry.boostRequested = true;
    logger.info(`TokenManager: mass boost richiesto per ${entry.name}`);
    if (typeof cb === "function" && typeof this.buildMassBoostBuffer === "function") {
      const buf = this.buildMassBoostBuffer(tokenObj);
      if (Buffer.isBuffer(buf)) cb(buf);
    }
  }

  setMassBoostExpire(index, cb) {
    const entry = this.ut[index];
    const tokenObj = this.valid[index];
    if (!entry || !tokenObj) return;
    if (typeof cb === "function" && typeof this.buildMassBoostExpireBuffer === "function") {
      const buf = this.buildMassBoostExpireBuffer(tokenObj);
      if (Buffer.isBuffer(buf)) cb(buf);
    }
  }

  changeSkin(index, skinName, cb) {
    const entry = this.ut[index];
    const tokenObj = this.valid[index];
    if (!entry || !tokenObj) return;
    if (typeof cb === "function" && typeof this.buildSkinBuffer === "function") {
      const buf = this.buildSkinBuffer(tokenObj, skinName);
      if (Buffer.isBuffer(buf)) cb(buf);
    }
  }
}

async function verifyToken(token) {
  try {
    const res = await fetch(
      "https://graph.facebook.com/me?access_token=" + token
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
