// config/index.js — ZeroExtens Bots PRO (improved)
// FIX velocità spawn: spawnDelay 300 -> 0 (respawn immediato, massima velocità).
export const config = {
    serverSettings: {
        port: 3000,
        secure: false,
        keyPath: 'path/to/privkey.pem',
        certPath: 'path/to/fullchain.pem',
        // Numero massimo di client contemporanei (protezione DDoS leggero)
        maxClients: 200,
        // Heartbeat interval ms per rilevare client zombie
        heartbeatInterval: 1000,
    },
    proxySettings: {
        protocol: "http",
        enableProxy: false,
        // Ruota proxy round-robin invece di shift/push (non consuma la lista)
        rotationMode: "round-robin",
    },
    facebookBotSettings: {
        // Quanti bot lanciare se il client (interfaccia del gioco) non ne
        // specifica un numero: basta cambiare questo valore.
        botAmount: 10,
        // Tetto massimo di bot per partita (evita di sovraccaricare il PC).
        maxBots: 5000,
        // true = usa i token Facebook dal file data/tokens.json per alcuni bot
        // false = tutti i bot sono ospiti anonimi, i token NON vengono usati
        useFacebookTokens: true,
        skin: {
            // Lista completa skin disponibili nel gioco
            names: [
                'fly', 'spider', 'lizard', 'bat', 'snake', 'fox', 'coyote',
                'hunter', 'sumo', 'bear', 'cougar', 'panther', 'lion',
                'crocodile', 'shark', 'mammoth', 'raptor', 't_rex', 'kraken',
                'tiny_fairy', 'small_goblin', 'young_elf', 'grove_spirit',
                'mystical_dwarf', 'brave_halfling', 'wild_werewolf',
                'powerful_sorcerer', 'stealthy_assassin', 'valiant_knight',
                // Nuove skin aggiunte
                'shadow_wolf', 'fire_dragon', 'ice_phoenix', 'thunder_eagle',
                'poison_scorpion', 'golden_tiger', 'dark_knight', 'arcane_mage',
            ],
            enable: true,
            // Se true usa la skin passata dal client (campo xev-bot-skin)
            // Se false usa sempre una skin casuale dalla lista
            preferClientSkin: true,
        },
        useMassBoost: true,
        // Massa iniziale base e moltiplicatore bonus allo spawn (134 * 3 = 402)
        initialSpawnMass: 134,
        spawnMassMultiplier: 3,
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
        path: '/stats',
    },
};
```[cite: 5]

### `core/Client.js`

```javascript
import { WebSocket } from "ws";
import { Minion } from "./Minion.js";
import { buffers, logger } from "../utils/index.js";
import { config } from "../config/index.js";
import { SmartBuffer } from "smart-buffer";

export default class Client {
  ws;
  bots;
  userX;
  userY;
  botAi;
  botName;
  botAmount;
  initialSpawnMass;
  spawnMassMultiplier;
  targetSpawnMass;
  isAlive;
  rQuadrant;
  playerName;
  botVShield;
  startedBots;
  stoppedBots;
  connectedBots;
  server;
  botTimeout;
  botInt;
  countInt;

  constructor(ws) {
    this.ws = ws;
    this.bots = [];
    this.userX = 0;
    this.userY = 0;
    this.botAi = false;
    this.server = null;
    this.botName = "ȤÊɌØ IS GOD";
    this.botAmount = config.facebookBotSettings.botAmount;
    this.initialSpawnMass = config.facebookBotSettings.initialSpawnMass ?? 134;
    this.spawnMassMultiplier = config.facebookBotSettings.spawnMassMultiplier ?? 3;
    this.targetSpawnMass = this.initialSpawnMass * this.spawnMassMultiplier;
    this.rQuadrant = 0;
    this.botInt = null;
    this.playerName = "ȤÊɌØ IS GOD";
    this.countInt = null;
    this.botTimeout = [];
    this.isAlive = false;
    this.connectedBots = 0;
    this.botVShield = false;
    this.stoppedBots = true;
    this.startedBots = false;
  }

  async handleMessage(buffer) {
    const reader = SmartBuffer.fromBuffer(buffer);
    const opcode = reader.readUInt8();
    switch (opcode) {
      case 0:
        this.server = reader.readStringNT();
        this.botName = reader.readStringNT();
        this.botAmount = reader.readUInt16LE();
        // Tetto massimo: se il client chiede più di maxBots, usa maxBots.
        this.botAmount = Math.max(
          1,
          Math.min(this.botAmount, config.facebookBotSettings.maxBots)
        );
        this.startBots();
        break;
      case 1:
        this.stopBots();
        break;
      case 2:
        reader.readUInt8() == 1
          ? (this.botAi = !!reader.readUInt8())
          : (this.botVShield = !!reader.readUInt8());
        break;
      case 3:
        for (const bot of this.bots)
          if (
            bot.ws?.readyState === 1 &&
            bot.isAlive &&
            !this.botAi &&
            bot.isNearMouse &&
            bot.followMouse
          )
            bot.send(buffers.eject(), true);
        break;
      case 4:
        for (const bot of this.bots)
          if (
            bot.ws?.readyState === 1 &&
            bot.isAlive &&
            !this.botAi &&
            bot.isNearMouse &&
            bot.followMouse
          )
            bot.send(buffers.split(), true);
        break;
      case 5:
        this.userX = reader.readInt32LE();
        this.userY = reader.readInt32LE();
        break;
      case 6:
        this.isAlive = !!reader.readUInt8();
        this.playerName = reader.readStringNT();
        break;
      case 7:
        this.rQuadrant = reader.readUInt8();
        break;
    }
  }

  startBots() {
    if (!this.startedBots) {
      this.stoppedBots = false;
      const maxBots = this.botAmount;
      this.botInt = setInterval(() => {
        if (this.connectedBots < maxBots && this.bots.length < maxBots) {
          this.bots.push(new Minion(this));
        }
      }, 300);
      this.countInt = setInterval(() => {
        this.bots = this.bots.filter((bot) => !bot.isClosed);
        const aliveBots = this.bots.filter(
          (bot) => bot.ws?.readyState === WebSocket.OPEN && bot.isAlive
        ).length;
        const facebookBots = this.bots.filter(
          (bot) =>
            bot.ws?.readyState === WebSocket.OPEN &&
            bot.isAlive &&
            bot.facebookBots
        ).length;
        this.ws?.send(
          buffers.sendBotCount(`${aliveBots}/${facebookBots}/${maxBots}`)
        );
      }, 300);
      logger.info(`Client Starting Bots.`);
    }
  }

  stopBots() {
    if (this.startedBots || !this.stoppedBots) {
      clearInterval(this.botInt);
      clearInterval(this.countInt);
      this.botTimeout.forEach((id) => clearTimeout(id));
      this.bots.forEach((bot) => bot.stop());
      this.botInt = null;
      this.countInt = null;
      this.bots.length = 0;
      this.stoppedBots = true;
      this.startedBots = false;
      this.botTimeout.length = 0;
      this.ws?.send(Buffer.from([1]));
      logger.warn(`Client Bots Stopped!`);
    }
  }
}
```[cite: 4, 5, 10]

### `core/Minion.js`

```javascript
import WebSocket from "ws";
import Entity from "./Entity.js";
import { manager } from "../server.js";
import { SmartBuffer } from "smart-buffer";
import { buffers, helper, logger } from "../utils/index.js";
import { config } from "../config/index.js";

export class Minion {
  t;
  ws;
  rX;
  rY;
  client;
  isAlive;
  proxyAgent;
  offsetX;
  offsetY;
  borderX;
  borderY;
  isClosed;
  ownCells;
  gameModeInt;
  playerCells;
  followMouse;
  isConnected;
  isNearMouse;
  encryptionKey;
  facebookBots;
  decryptionKey;
  mapOffsetFixed;
  spawnMass;
  bonusSpawnMass;
  moveInt;
  moveInterval;
  errorTimeout;
  myCellIds;
  followMouseTimeout;
  spawnTimeout;

  constructor(client) {
    this.ws = null;
    this.rX = 1;
    this.rY = 1;
    this.offsetX = 0;
    this.offsetY = 0;
    this.borderX = 0;
    this.borderY = 0;
    this.myCellIds = {};
    this.ownCells = [];
    this.moveInt = null;
    this.moveInterval = null;
    this.t = config.facebookBotSettings.useFacebookTokens ? manager.t() : -1;
    this.client = client;
    this.isAlive = false;
    this.isClosed = false;
    this.gameModeInt = -1;
    this.playerCells = [];
    this.encryptionKey = 0;
    this.decryptionKey = 0;
    this.followMouse = false;
    this.errorTimeout = null;
    this.spawnTimeout = null;
    this.isConnected = false;
    this.isNearMouse = false;
    this.facebookBots = false;
    this.mapOffsetFixed = false;
    const baseMass = config.facebookBotSettings.initialSpawnMass ?? 134;
    const multiplier = config.facebookBotSettings.spawnMassMultiplier ?? 3;
    this.spawnMass = baseMass;
    this.bonusSpawnMass = baseMass * multiplier;
    this.followMouseTimeout = null;
    this.proxyAgent = helper.getProxy();
    this.connect();
  }
  connect() {
    if (!this.client?.server) return;
    this.ws = new WebSocket(this.client.server, {
      agent: this.proxyAgent,
      headers: helper.generateHeaders(),
      rejectUnauthorized: false,
    });
    this.ws.binaryType = "nodebuffer";
    this.ws.onopen = this.onopen.bind(this);
    this.ws.onclose = this.onclose.bind(this);
    this.ws.onerror = this.onerror.bind(this);
    this.ws.onmessage = this.onmessage.bind(this);
  }
  send(buffer, encrypt = false) {
    if (!buffer || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    if (encrypt && this.encryptionKey) {
      buffer = helper.xorBuffer(buffer, this.encryptionKey);
      this.encryptionKey = helper.rotateKey(this.encryptionKey);
    }
    if (buffer && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(buffer);
    }
  }
  onopen() {
    this.send(buffers.protocolVersion());
    this.send(buffers.protocolKey());
  }
  onclose() {
    this.isClosed = true;
    this.clearIntervals();
    this.clearTimeouts();
    this.client.connectedBots = Math.max(0, this.client.connectedBots - 1);
    if (this.t !== -1 && this.facebookBots) {
      manager.releaseToken(this.t, () => {
        this.t = -1;
        this.facebookBots = false;
      });
    }
  }
  onerror() {
    this.isClosed = true;
    this.clearTimeouts();
    this.clearIntervals();
    this.facebookBots = false;
    this.errorTimeout = setTimeout(() => {
      if (
        this.ws?.readyState === WebSocket.CONNECTING ||
        this.ws?.readyState === WebSocket.OPEN
      ) {
        this.ws.close();
      }
    }, 1000);
  }
  onmessage({ data: buffer }) {
    if (!buffer) return;
    let processedBuffer = buffer;
    if (this.decryptionKey) {
      processedBuffer = helper.xorBuffer(
        processedBuffer,
        this.decryptionKey ^ 31128
      );
    }
    if (!processedBuffer) return;
    this.handleBuffer(processedBuffer);
  }
  handleBuffer(buffer) {
    if (!buffer) return;
    const reader = SmartBuffer.fromBuffer(buffer);
    const messageType = reader.readUInt8();
    switch (messageType) {
      case 18:
        this.myCellIds = {};
        this.ownCells = [];
        this.playerCells = [];
        break;
      case 32:
        const cellId = reader.readUInt32LE();
        this.myCellIds[cellId] = cellId;
        if (!this.isAlive) {
          this.isAlive = true;
          const baseMass = config.facebookBotSettings.initialSpawnMass ?? 134;
          const multiplier = config.facebookBotSettings.spawnMassMultiplier ?? 3;
          this.spawnMass = baseMass;
          this.bonusSpawnMass = baseMass * multiplier;
          this.clearIntervals();
          this.moveInterval = setInterval(() => this.move(), 50);
          this.moveInt = this.moveInterval;
          if (!this.client.startedBots && !this.client.stoppedBots) {
            this.client.startedBots = true;
            logger.info("Bots started.");
          }
          if (!this.followMouseTimeout && !this.followMouse) {
            this.followMouseTimeout = setTimeout(
              () => (this.followMouse = true),
              7000
            );
          }
          if (this.t !== -1 && !this.facebookBots) {
            manager.requestLogin(this.t, (loginBuffer) => {
              this.send(loginBuffer, true);
            });
            this.facebookBots = true;
            this.useMassBoost();
          }
        }
        break;
      case 69:
        this.ghostCells(reader);
        break;
      case 85:
        logger.info("Mass boost activated");
        break;
      case 103:
        this.facebookBots = true;
        this.useMassBoost();
        manager.buyMassBoost(this.t, (massBoostBuffer) => {
          this.send(massBoostBuffer, true);
        });
        break;
      case 104:
        this.facebookBots = false;
        manager.releaseToken(this.t, () => {
          this.t = -1;
          this.facebookBots = false;
        });
        break;
      case 241:
        this.isConnected = true;
        this.client.connectedBots++;
        if (!this.client.server) break;
        this.decryptionKey = reader.readUInt32LE();
        const serverMatch = this.client.server.match(
          /wss:\/\/(web-arenas-live-[\w-]+\.agario\.miniclippt\.com\/[\w-]+\/[\d-]+)/
        );
        if (serverMatch && serverMatch[1]) {
          this.encryptionKey = helper.murmur2(
            "" + serverMatch[1] + reader.readStringNT("utf-8"),
            255
          );
        }
        break;
      case 242:
        this.send(buffers.spawn(this.client.botName), true);
        break;
      case 255:
        this.handleMessage(
          helper.uncompressBuffer(
            reader.toBuffer().subarray(5),
            Buffer.alloc(reader.readUInt32LE())
          )
        );
        break;
    }
  }
  useMassBoost() {
    if (this.t === -1) return;
    const currentTime = Date.now();
    const accountName = manager.ut[this.t]?.name;
    if (!accountName) return;
    const massBoostExpire = helper.getMassBoostExpire(accountName);
    if (massBoostExpire && currentTime < massBoostExpire) return;
    if (config.facebookBotSettings.useMassBoost && this.facebookBots) {
      manager.buyMassBoost(this.t, (buyBuffer) => {
        this.send(buyBuffer, true);
      });
      manager.setMassBoostExpire(this.t, (expireBuffer) => {
        this.send(expireBuffer, true);
      });
      helper.clearExpiredMassBoosts();
      helper.setMassBoostExpire(accountName, currentTime + 60 * 60 * 1000);
      logger.info("Mass boost activated");
    }
  }
  handleMessage(buffer) {
    if (!buffer) return;
    const reader = SmartBuffer.fromBuffer(buffer);
    const messageType = reader.readUInt8();
    switch (messageType) {
      case 16:
        this.updateNodes(reader);
        break;
      case 64:
        this.updateOffset(reader);
        break;
    }
  }
  ghostCells(reader) {
    reader.readOffset += 2;
    const x = reader.readInt32LE() - this.offsetX;
    const y = reader.readInt32LE() - this.offsetY;
    let quadrant;
    if (x < 0 && y < 0) quadrant = 1;
    else if (x > 0 && y < 0) quadrant = 2;
    else if (x > 0 && y > 0) quadrant = 3;
    else quadrant = 4;
    const quadrantMappings = [
      [
        [1, 1],
        [-1, 1],
        [-1, -1],
        [1, -1],
      ],
      [
        [-1, 1],
        [1, 1],
        [1, -1],
        [-1, -1],
      ],
      [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ],
      [
        [1, -1],
        [-1, -1],
        [-1, 1],
        [1, 1],
      ],
    ];
    if (
      this.client.rQuadrant < 1 ||
      this.client.rQuadrant > 4 ||
      this.gameModeInt === 3
    ) {
      return;
    }
    const mapping = quadrantMappings[this.client.rQuadrant - 1];
    [this.rX, this.rY] = mapping[quadrant - 1];
  }
  updateNodes(reader) {
    const removedCount = reader.readUInt16LE();
    for (let i = 0; i < removedCount; i++) {
      if (this.playerCells[reader.readUInt32LE()]) {
        const cell = this.playerCells[reader.readUInt32LE()];
        if (cell) cell.destroy(this);
      }
    }
    while (true) {
      const cellId = reader.readUInt32LE();
      if (cellId === 0) break;
      const x = reader.readInt32LE();
      const y = reader.readInt32LE();
      const size = reader.readUInt16LE();
      const flags = reader.readUInt8();
      const isVirus = !!(flags & 1);
      let skinName = null;
      let color = null;
      let name = null;
      let extraFlags = 0;
      if (flags & 128) {
        extraFlags = reader.readUInt8();
      }
      if (flags & 2) {
        color = helper.intToHex(
          (reader.readUInt8() << 16) |
            (reader.readUInt8() << 8) |
            reader.readUInt8()
        );
      }
      if (flags & 4) name = reader.readStringNT("utf8");
      if (flags & 8) skinName = reader.readStringNT("utf8");
      const isAgitated = !!(flags & 16);
      const isFood = !!(extraFlags & 1);
      const isFriend = !!(extraFlags & 2);
      let accountId = 0;
      if (extraFlags & 4) {
        reader.readOffset += 4;
        accountId = reader.readUInt32LE(reader.readOffset - 4);
      }
      let cell = this.playerCells[cellId];
      if (!cell) {
        cell = new Entity(cellId, accountId);
        this.playerCells[cellId] = cell;
      }
      if (color !== null) {
        cell.color = color;
      }
      if (skinName !== null) {
        cell.name = unescape(encodeURIComponent(skinName));
      }
      if (name !== null) {
        cell.skinName = name;
      }
      if (this.myCellIds[cellId] && this.ownCells.indexOf(cell) === -1) {
        cell.isMine = true;
        this.ownCells.push(cell);
      }
      cell.x = x;
      cell.y = y;
      cell.size = size;
      cell.isFood = isFood;
      cell.isVirus = isVirus;
      cell.agitated = isAgitated;
      cell.isFriend = isFriend;
      cell.accountID = accountId;
    }
    const eatenCount = reader.readUInt16LE();
    for (let i = 0; i < eatenCount; i++) {
      const cellId = reader.readUInt32LE();
      if (this.playerCells[cellId]) {
        this.playerCells[cellId].destroy(this);
      }
    }
    if (this.isAlive && this.ownCells.length === 0) {
      this.clearIntervals();
      if (!this.facebookBots && this.followMouseTimeout) {
        clearTimeout(this.followMouseTimeout);
        this.followMouse = false;
        this.followMouseTimeout = null;
      }
      this.isAlive = false;
      this.isNearMouse = false;
      const skinSettings = config.facebookBotSettings.skin;
      if (skinSettings.enable && this.facebookBots && this.t !== -1) {
        const randomIndex = Math.floor(
          Math.random() * skinSettings.names.length
        );
        const skinName = skinSettings.names[randomIndex];
        manager.changeSkin(this.t, skinName, (skinBuffer) => {
          this.send(skinBuffer, true);
        });
      }
      this.spawnTimeout = setTimeout(() => {
        if (!this.isClosed && this.ws?.readyState === WebSocket.OPEN) {
          this.send(buffers.spawn(this.client.botName), true);
        }
      }, 0);
    }
  }
  updateOffset(reader) {
    const minX = reader.readDoubleLE();
    const minY = reader.readDoubleLE();
    const maxX = reader.readDoubleLE();
    const maxY = reader.readDoubleLE();
    if (!this.mapOffsetFixed) {
      this.borderX = maxX - minX;
      this.borderY = maxY - minY;
      if (maxX - minX > 14000) {
        this.offsetX = (minX + maxX) / 2;
      }
      if (maxY - minY > 14000) {
        this.offsetY = (minY + maxY) / 2;
      }
      this.gameModeInt = reader.readUInt8();
      this.mapOffsetFixed = true;
    }
  }
  checkEnemies(x, y, size) {
    const enemies = [];
    for (const cell of Object.values(this.playerCells)) {
      if (cell.isFood) continue;
      if (cell.isMine) continue;
      if (cell.isVirus) continue;
      if (cell.isFriend) continue;
      if (helper.size2mass(size) > 2000) continue;
      if (cell.name == this.client.playerName && this.client.isAlive) continue;
      if (cell.name == unescape(encodeURIComponent(this.client.botName)))
        continue;
      const dx = cell.x - x;
      const dy = cell.y - y;
      const isBigger = cell.size > size * 0.85;
      const distance = Math.hypot(dx, dy) - size - cell.size;
      const isClose = distance < 150;
      const sizeRatio = helper.size2mass(cell.size) / helper.size2mass(size);
      if (isBigger && isClose) {
        enemies.push({
          dx: dx,
          dy: dy,
          distance: distance,
          sizeRatio: sizeRatio,
        });
      }
    }
    return enemies;
  }
  nearestPlayer(x, y, size) {
    const maxDistance = 2000;
    const dxToMouse = this.client.userX / this.rX - x;
    const dyToMouse = this.client.userY / this.rY - y;
    const mouseDistance = 1 + Math.hypot(dxToMouse, dyToMouse);
    let moveX = dxToMouse / mouseDistance;
    let moveY = dyToMouse / mouseDistance;
    const enemies = this.checkEnemies(x, y, size);
    if (enemies.length === 0) {
      return {
        x: this.client.userX / this.rX + this.offsetX,
        y: this.client.userY / this.rY + this.offsetY,
      };
    }
    for (const { dx, dy, distance, sizeRatio } of enemies) {
      const force = -10 * sizeRatio;
      moveX += ((dx / distance) * force) / distance;
      moveY += ((dy / distance) * force) / distance;
    }
    const totalForce = 1 + Math.hypot(moveX, moveY);
    const targetX = x + (moveX / totalForce) * maxDistance;
    const targetY = y + (moveY / totalForce) * maxDistance;
    return { x: targetX, y: targetY };
  }
  nearestEntity(type, x, y, size) {
    let nearest = null;
    let minDistance = Infinity;
    const enemies = type === "isFood" ? this.checkEnemies(x, y, size) : [];
    for (const cell of Object.values(this.playerCells)) {
      let isValid = false;
      switch (type) {
        case "isFood":
          isValid =
            !cell.isFriend && !cell.isVirus && cell.isFood && !cell.agitated;
          break;
        case "isVirus":
          isValid =
            !cell.isFriend && cell.isVirus && !cell.isFood && !cell.agitated;
          break;
      }
      if (!isValid) continue;
      const distance = helper.calculateDistance(x, y, cell.x, cell.y);
      if (type === "isFood") {
        let isDangerous = false;
        for (const enemy of enemies) {
          const enemyDistance = helper.calculateDistance(
            enemy.dx + x,
            enemy.dy + y,
            cell.x,
            cell.y
          );
          if (enemyDistance < 1000) {
            isDangerous = true;
            break;
          }
        }
        if (isDangerous) continue;
      }
      if (distance < minDistance) {
        nearest = cell;
        minDistance = distance;
      }
    }
    return { distance: minDistance, entity: nearest };
  }
  move() {
    if (this.isClosed || !this.isAlive || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.clearIntervals();
      return;
    }
    const cells = this.ownCells;
    if (!cells || cells.length === 0) return;
    const center = { x: 0, y: 0, size: 0 };
    const cellCount = cells.length;
    for (const { x, y, size } of cells) {
      center.x += x;
      center.y += y;
      center.size += size;
    }
    center.x /= cellCount;
    center.y /= cellCount;
    const playerTarget = this.nearestPlayer(center.x, center.y, center.size);
    const foodTarget = this.nearestEntity(
      "isFood",
      center.x,
      center.y,
      center.size
    );
    const virusTarget = this.nearestEntity(
      "isVirus",
      center.x,
      center.y,
      center.size
    );
    const mouseDistance = helper.calculateDistance(
      center.x,
      center.y,
      this.client.userX / this.rX,
      this.client.userY / this.rY
    );
    let targetX = playerTarget.x;
    let targetY = playerTarget.y;
    this.isNearMouse =
      mouseDistance < 4000 + helper.size2mass(center.size) * 0.5;
    if (!this.client.isAlive) {
      targetX = playerTarget.x;
      targetY = playerTarget.y;
    }
    if (this.followMouse) {
      const useAI = this.client.botAi;
      const useVShield = this.client.botVShield;
      if (useAI && useVShield) {
        if (virusTarget.entity) {
          targetX = virusTarget.entity.x;
          targetY = virusTarget.entity.y;
        } else if (foodTarget.entity) {
          targetX = foodTarget.entity.x;
          targetY = foodTarget.entity.y;
        }
      } else if (!useAI && useVShield) {
        if (virusTarget.entity && virusTarget.distance < 10000) {
          targetX = virusTarget.entity.x;
          targetY = virusTarget.entity.y;
        }
      } else if (useAI && !useVShield) {
        if (foodTarget.entity) {
          targetX = foodTarget.entity.x;
          targetY = foodTarget.entity.y;
        }
      }
    } else if (foodTarget.entity) {
      targetX = foodTarget.entity.x;
      targetY = foodTarget.entity.y;
    }
    const moveBuffer = buffers.moveTo(targetX, targetY, this.decryptionKey);
    if (moveBuffer) {
      this.send(moveBuffer, true);
    }
  }
  clearIntervals() {
    if (this.moveInterval) {
      clearInterval(this.moveInterval);
      this.moveInterval = null;
    }
    if (this.moveInt) {
      clearInterval(this.moveInt);
      this.moveInt = null;
    }
  }
  clearTimeouts() {
    if (this.spawnTimeout) {
      clearTimeout(this.spawnTimeout);
      this.spawnTimeout = null;
    }
    if (this.errorTimeout) {
      clearTimeout(this.errorTimeout);
      this.errorTimeout = null;
    }
    if (this.followMouseTimeout) {
      clearTimeout(this.followMouseTimeout);
      this.followMouseTimeout = null;
    }
  }
  stop() {
    this.isClosed = true;
    this.clearIntervals();
    this.clearTimeouts();
    if (this.ws) {
      try {
        this.ws.terminate();
      } catch {}
    }
    manager.clearTokenUsage();
  }
}
```[cite: 6, 7]

### `utils/helper.js`

```javascript
import fs from "fs";
import path from "path";
import http from "http";
import https from "https";
import { config } from "../config/index.js";
import { fileURLToPath } from 'url';
import { logger } from './logger.js';
import { HttpsProxyAgent } from "https-proxy-agent";
const MASS_BOOST_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '../data/boost.json');
export const helper = {
    proxies: [],
    intToHex(color) {
        let c = color.toString(16);
        for (; c.length < 6;) {
            c = "0" + c;
        }
        return "#" + c;
    },
    size2mass(size) {
        return size * size / 100;
    },
    createServer() {
        if (config.serverSettings.secure) {
            return https.createServer({
                key: fs.readFileSync(config.serverSettings.keyPath),
                cert: fs.readFileSync(config.serverSettings.certPath),
            });
        }
        else {
            return http.createServer();
        }
    },
    loadMassBoostData() {
        try {
            const raw = fs.readFileSync(MASS_BOOST_FILE, "utf8");
            return JSON.parse(raw);
        }
        catch {
            return {};
        }
    },
    saveMassBoostData(data) {
        fs.writeFileSync(MASS_BOOST_FILE, JSON.stringify(data, null, 2));
    },
    getMassBoostExpire(name) {
        const data = this.loadMassBoostData();
        return data[name] ?? null;
    },
    setMassBoostExpire(name, expireAt) {
        const data = this.loadMassBoostData();
        data[name] = expireAt;
        this.saveMassBoostData(data);
    },
    clearExpiredMassBoosts() {
        const now = Date.now();
        const data = this.loadMassBoostData();
        let changed = false;
        for (const [name, expire] of Object.entries(data)) {
            const expireNum = expire;
            if (expireNum < now) {
                delete data[name];
                changed = true;
            }
        }
        if (changed)
            this.saveMassBoostData(data);
    },
    setupProxies() {
        try {
            const filePath = path.join(path.dirname(fileURLToPath(import.meta.url)), '../config/proxies.txt');
            const data = fs.readFileSync(filePath, 'utf-8');
            this.proxies = data.split('\n').filter(proxy => proxy.trim() !== '');
        }
        catch (error) {
            logger.warn(`Error reading proxies from file: ${error.message}`);
        }
    },
    getProxy() {
        const protocol = config.proxySettings.protocol;
        const proxy = this.proxies.shift();
        this.proxies.push(proxy);
        if (!config.proxySettings.enableProxy)
            return undefined;
        return new HttpsProxyAgent(`${protocol}://${proxy}`);
    },
    generateHeaders() {
        const langs = [
            ['en-US', 'en'],
            ['en-GB', 'en'],
            ['fr-FR', 'fr'],
            ['de-DE', 'de'],
        ];
        const lang = langs[Math.floor(Math.random() * langs.length)];
        const weight = Math.max(0.1, Math.random() * 0.9).toFixed(1);
        return {
            'Accept-Encoding': 'gzip, deflate, br, zstd',
            'Accept-Language': `${lang[0]},${lang[1]};q=${weight}`,
            'Pragma': 'no-cache',
            'Connection': 'Upgrade',
            'Cache-Control': 'no-cache',
            'Origin': 'https://agar.io',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36'
        };
    },
    calculateDistance(botX, botY, targetX, targetY) {
        return Math.hypot(targetX - botX, targetY - botY);
    },
    rotateKey: function (key) {
        key = Math.imul(key, 1540483477) >> 0;
        key = (Math.imul(key >>> 24 ^ key, 1540483477) >> 0) ^ 114296087;
        key = Math.imul(key >>> 13 ^ key, 1540483477) >> 0;
        return key >>> 15 ^ key;
    },
    xorBuffer: function (buffer, key) {
        if (!buffer || typeof buffer.byteLength !== "number") return null;
        if (!key) return buffer;
        for (let i = 0; i < buffer.byteLength; i++)
            buffer.writeUInt8(buffer.readUInt8(i) ^ key >>> (i % 4 * 8) & 255, i);
        return buffer;
    },
    uncompressBuffer: function (input, output) {
        for (let i = 0, j = 0; i < input.length;) {
            const byte = input[i++];
            let literalsLength = byte >> 4;
            if (literalsLength > 0) {
                let length = literalsLength + 240;
                while (length === 255) {
                    length = input[i++];
                    literalsLength += length;
                }
                ;
                const end = i + literalsLength;
                while (i < end)
                    output[j++] = input[i++];
                if (i === input.length)
                    return output;
            }
            ;
            const offset = input[i++] | (input[i++] << 8);
            if (offset === 0 || offset > j)
                return -(i - 2);
            let matchLength = byte & 15;
            let length = matchLength + 240;
            while (length === 255) {
                length = input[i++];
                matchLength += length;
            }
            ;
            let pos = j - offset;
            const end = j + matchLength + 4;
            while (j < end)
                output[j++] = output[pos++];
        }
        return output;
    },
    murmur2(str, seed) {
        let l = str.length, h = seed ^ l, i = 0, k;
        while (l >= 4) {
            k =
                (str.charCodeAt(i) & 0xff) |
                    ((str.charCodeAt(++i) & 0xff) << 8) |
                    ((str.charCodeAt(++i) & 0xff) << 16) |
                    ((str.charCodeAt(++i) & 0xff) << 24);
            k =
                (k & 0xffff) * 0x5bd1e995 +
                    ((((k >>> 16) * 0x5bd1e995) & 0xffff) << 16);
            k ^= k >>> 24;
            k =
                (k & 0xffff) * 0x5bd1e995 +
                    ((((k >>> 16) * 0x5bd1e995) & 0xffff) << 16);
            h =
                ((h & 0xffff) * 0x5bd1e995 +
                    ((((h >>> 16) * 0x5bd1e995) & 0xffff) << 16)) ^
                    k;
            l -= 4;
            ++i;
        }
        switch (l) {
            case 3: h ^= (str.charCodeAt(i + 2) & 0xff) << 16;
            case 2: h ^= (str.charCodeAt(i + 1) & 0xff) << 8;
            case 1:
                h ^= str.charCodeAt(i) & 0xff;
                h =
                    (h & 0xffff) * 0x5bd1e995 +
                        ((((h >>> 16) * 0x5bd1e995) & 0xffff) << 16);
        }
        h ^= h >>> 13;
        h =
            (h & 0xffff) * 0x5bd1e995 +
                ((((h >>> 16) * 0x5bd1e995) & 0xffff) << 16);
        h ^= h >>> 15;
        return h >>> 0;
    }
};
```[cite: 11]
