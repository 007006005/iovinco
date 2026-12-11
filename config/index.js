// config/index.js — ZeroExtens Bots PRO (improved)
// FIX velocità spawn: spawnDelay 300 -> 0 (respawn immediato, massima velocità).
import fs from "node:fs";
import path from "node:path";
import { ProxyRotator } from "./proxyRotator.js";

/**
 * Carica una lista di proxy da un file (.json o .txt) senza alterarne il contenuto.
 * @param {string} [filePath]
 * @returns {string[]}
 */
function loadProxiesFromFile(filePath) {
    if (!filePath) return [];
    const resolved = path.resolve(process.cwd(), filePath);
    if (!fs.existsSync(resolved)) return [];

    const content = fs.readFileSync(resolved, "utf8").trim();
    if (!content) return [];

    if (resolved.endsWith(".json")) {
        const parsed = JSON.parse(content);
        return Array.isArray(parsed) ? [...parsed] : [];
    }

    return content
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith("#"));
}

export const config = {
    serverSettings: {
        port: 3000,
        secure: false,
        keyPath: "path/to/privkey.pem",
        certPath: "path/to/fullchain.pem",
        // Numero massimo di client contemporanei (protezione DDoS leggero)
        maxClients: 200,
        // Heartbeat interval ms per rilevare client zombie
        heartbeatInterval: 1000,
    },
    proxySettings: {
        protocol: "http",
        enableProxy: true,
        // Ruota proxy round-robin invece di shift/push (non consuma la lista)
        rotationMode: "round-robin",
        // Percorso opzionale a un file di proxy (es. "data/proxies.txt" o "data/proxies.json")
        filePath: "",
        // Lista proxy inline (non viene mai mutata)
        list: [
            "45.38.107.97:6014",
            "198.23.243.226:6361",
            "38.154.185.97:6370",
            "198.46.161.42:5092",
            "64.137.10.153:5803",
            "104.164.49.38:7693",
            "23.26.71.145:5628",
            "104.239.107.47:5699",
            "23.27.208.120:5830",
            "23.229.19.94:8689",
        ],
    },
    facebookBotSettings: {
        // Quanti bot lanciare se il client (interfaccia del gioco) non ne
        // specifica un numero: basta cambiare questo valore.
        botAmount: 10,
        // Tetto massimo di bot per partita (evita di sovraccaricare il PC).
        maxBots: 5000,
        // true = usa i token Facebook dal file data/tokens.json per tutti i bot
        // false = tutti i bot sono ospiti anonimi, i token NON vengono usati
        useFacebookTokens: true,
        skin: {
            // Lista completa skin disponibili nel gioco
            names: [
                "fly", "spider", "lizard", "bat", "snake", "fox", "coyote",
                "hunter", "sumo", "bear", "cougar", "panther", "lion",
                "crocodile", "shark", "mammoth", "raptor", "t_rex", "kraken",
                "tiny_fairy", "small_goblin", "young_elf", "grove_spirit",
                "mystical_dwarf", "brave_halfling", "wild_werewolf",
                "powerful_sorcerer", "stealthy_assassin", "valiant_knight",
                // Nuove skin aggiunte
                "shadow_wolf", "fire_dragon", "ice_phoenix", "thunder_eagle",
                "poison_scorpion", "golden_tiger", "dark_knight", "arcane_mage",
            ],
            enable: true,
            // Se true usa la skin passata dal client (campo xev-bot-skin)
            // Se false usa sempre una skin casuale dalla lista
            preferClientSkin: true,
        },
        useMassBoost: true,
        // Massa massima da impostare quando il client attiva maxMassMode
        // delt.io/doublesplit/agar con token FB: 150
        maxMassValues: {
            delt: 134,
            agar: 134,
            doublesplit: 134,
        },
        // FIX: delay in ms tra uno spawn e il successivo (anti-flood).
        // Prima era 300; ora 0 per respawn immediato (massima velocità).
        spawnDelay: 0,
        // Quante volte un bot può morire prima di fermarsi (0 = infinito)
        maxDeaths: 0,
        // Auto-reconnect se il WS cade
        autoReconnect: true,
        // FIX riconnessione rapida: delay base ridotto e niente backoff lungo.
        reconnectDelay: 0,
        // 0 = infinite retries (bots never give up reconnecting)
        maxReconnectAttempts: Infinity,
    },
    // Statistiche esposte via HTTP /stats (JSON)
    stats: {
        enable: true,
        path: "/stats",
    },
};

const combinedProxies = [
    ...(Array.isArray(config.proxySettings.list) ? config.proxySettings.list : []),
    ...loadProxiesFromFile(config.proxySettings.filePath),
];

// Istanza condivisa pronta all'uso nel modulo bot / server:
// const proxyUrl = proxyRotator.next();
export const proxyRotator = new ProxyRotator(combinedProxies, config.proxySettings);
```[cite: 1]

### Nota importante sul modulo dei bot
`TokenManager` fornisce il token tramite `t()` e `this.valid[idx].token`: affinché **ogni** bot lo riceva davvero alla nascita, anche il file che crea il singolo bot deve chiamare `tokenManager.t()` (e non assegnare il token solo a una percentuale o solo quando `t() >= 0` senza fallback). Se vuoi che controlli o aggiorni anche il file che crea i bot, incollalo pure qui.
