import WebSocket from "ws";
import Entity from "./Entity.js";
import { manager } from "../server.js";
import { SmartBuffer } from "smart-buffer";
import { buffers, helper, logger } from "../utils/index.js";
import { config } from "../config/index.js";

const MAX_BONUS_SPAWN_MASS = 134;
const activeMinions = new Set();
let lastLoggedActiveSummary = "";

function logActiveBotsCount(force = false) {
  let maxCount = 0;
  let guestCount = 0;
  for (const minion of activeMinions) {
    if (minion.accountLevel === "MAX" || minion.facebookBots) {
      maxCount++;
    } else {
      guestCount++;
    }
  }
  const totalActive = activeMinions.size;
  const summary = `${totalActive}|${maxCount}|${guestCount}`;
  if (force || summary !== lastLoggedActiveSummary) {
    lastLoggedActiveSummary = summary;
    logger.info(
      `Active bots: ${totalActive} (MAX: ${maxCount} | GUEST: ${guestCount})`
    );
  }
}

export class Minion {
  t;
  ws;
  rX;
  rY;
  client;
  isAlive;
  isCountedActive;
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
  accountLevel;
  decryptionKey;
  mapOffsetFixed;
  spawnMass;
  bonusSpawnMass;
  targetSpawnMass;
  spawnMassLogged;
  reached134Logged;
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
    this.isCountedActive = false;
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
    this.facebookBots = this.t !== -1;
    this.accountLevel = this.facebookBots ? "MAX" : "GUEST";
    this.mapOffsetFixed = false;
    this.applyMassProfile();
    this.spawnMassLogged = false;
    this.reached134Logged = false;
    this.followMouseTimeout = null;
    this.proxyAgent = helper.getProxy();
    this.connect();
  }
  setActiveState(active) {
    if (active) {
      if (!this.isCountedActive) {
        this.isCountedActive = true;
        activeMinions.add(this);
        logActiveBotsCount();
      }
    } else if (this.isCountedActive) {
      this.isCountedActive = false;
      activeMinions.delete(this);
      logActiveBotsCount();
    }
  }
  applyMassProfile() {
    const fbSettings = config.facebookBotSettings;
    const rawBase = fbSettings.initialSpawnMass ?? MAX_BONUS_SPAWN_MASS;
    const rawMult = fbSettings.spawnMassMultiplier ?? 1;
    const cappedBonus = Math.min(
      MAX_BONUS_SPAWN_MASS,
      Math.max(1, rawBase * rawMult)
    );
    const fbProfile = fbSettings.facebookAccountProfile ?? {};
    if (this.t !== -1 || this.facebookBots) {
      this.facebookBots = true;
      this.accountLevel = fbProfile.maxLevel === false ? "STANDARD" : "MAX";
      const profileMass = Math.min(
        MAX_BONUS_SPAWN_MASS,
        fbProfile.spawnMass ?? cappedBonus
      );
      this.spawnMass = profileMass;
      this.bonusSpawnMass = profileMass;
      this.targetSpawnMass = Math.min(
        MAX_BONUS_SPAWN_MASS,
        fbProfile.targetMass ?? profileMass
      );
    } else {
      this.accountLevel = "GUEST";
      this.spawnMass = Math.min(MAX_BONUS_SPAWN_MASS, rawBase);
      this.bonusSpawnMass = cappedBonus;
      this.targetSpawnMass = Math.min(
        MAX_BONUS_SPAWN_MASS,
        fbSettings.targetSpawnMass ?? MAX_BONUS_SPAWN_MASS
      );
    }
    if (this.isCountedActive) {
      logActiveBotsCount();
    }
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
    this.isAlive = false;
    this.setActiveState(false);
    this.clearIntervals();
    this.clearTimeouts();
    this.client.connectedBots = Math.max(0, this.client.connectedBots - 1);
    if (this.t !== -1 && this.facebookBots) {
      manager.releaseToken(this.t, () => {
        this.t = -1;
        this.facebookBots = false;
        this.accountLevel = "GUEST";
      });
    }
  }
  onerror() {
    this.isClosed = true;
    this.isAlive = false;
    this.setActiveState(false);
    this.clearTimeouts();
    this.clearIntervals();
    this.facebookBots = false;
    this.accountLevel = "GUEST";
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
        this.spawnMassLogged = false;
        this.reached134Logged = false;
        break;
      case 32:
        const cellId = reader.readUInt32LE();
        this.myCellIds[cellId] = cellId;
        if (!this.isAlive) {
          this.isAlive = true;
          this.setActiveState(true);
          this.spawnMassLogged = false;
          this.reached134Logged = false;
          this.applyMassProfile();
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
          if (this.t !== -1) {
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
        this.applyMassProfile();
        this.useMassBoost();
        manager.buyMassBoost(this.t, (massBoostBuffer) => {
          this.send(massBoostBuffer, true);
        });
        break;
      case 104:
        this.facebookBots = false;
        this.accountLevel = "GUEST";
        this.applyMassProfile();
        manager.releaseToken(this.t, () => {
          this.t = -1;
          this.facebookBots = false;
          this.applyMassProfile();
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

      if (cell.isMine && cell.size > 0) {
        const actualMass = Math.round(helper.size2mass(cell.size));
        if (!this.spawnMassLogged) {
          this.spawnMassLogged = true;
          const matchesTarget =
            Math.abs(actualMass - this.targetSpawnMass) <= 3;
          logger.info(
            `Spawn mass [${this.accountLevel}] -> actual: ${actualMass} (size: ${cell.size}) | spawnMass: ${this.spawnMass} | target(${this.targetSpawnMass}): ${matchesTarget ? "YES" : "NO"}`
          );
        }
        if (actualMass >= MAX_BONUS_SPAWN_MASS && !this.reached134Logged) {
          this.reached134Logged = true;
          logger.info(
            `Mass milestone [${this.accountLevel}] -> reached ${actualMass} (>= ${MAX_BONUS_SPAWN_MASS})`
          );
        }
      }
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
      this.setActiveState(false);
      this.isNearMouse = false;
      this.spawnMassLogged = false;
      this.reached134Logged = false;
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
    this.isAlive = false;
    this.setActiveState(false);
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
