import { WebSocket } from "ws";
import { Minion } from "./Minion.js";
import { buffers, logger } from "../utils/index.js";
import { config } from "../config/index.js";
import { SmartBuffer } from "smart-buffer";

const SPAWN_LOOP_MS = 50;
const SPAWN_BATCH_PER_TICK = 6;
const COUNT_LOOP_MS = 300;

export default class Client {
  ws;
  bots;
  userX;
  userY;
  botAi;
  botName;
  botAmount;
  playerKill;
  killTarget;
  targetPlayer;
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
    this.playerKill = false;
    this.killTarget = "";
    this.targetPlayer = "";
    this.server = null;
    this.botName = "ȤÊɌØ IS GOD";
    this.botAmount = config.facebookBotSettings.botAmount;
    this.initialSpawnMass = config.facebookBotSettings.initialSpawnMass ?? 100;
    this.spawnMassMultiplier = config.facebookBotSettings.spawnMassMultiplier ?? 1340;
    this.targetSpawnMass = Math.min(
      1340,
      this.initialSpawnMass * this.spawnMassMultiplier
    );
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
      case 8:
        if (reader.remaining() >= 1) {
          this.playerKill = !!reader.readUInt8();
        }
        if (reader.remaining() > 0) {
          const name = reader.readStringNT();
          this.killTarget = name;
          this.targetPlayer = name;
        }
        break;
    }
  }

  getLivePoolCount() {
    this.bots = this.bots.filter(
      (bot) =>
        bot &&
        !bot.isClosed &&
        bot.ws?.readyState !== WebSocket.CLOSED &&
        bot.ws?.readyState !== WebSocket.CLOSING
    );
    return this.bots.length;
  }

  startBots() {
    if (this.botInt) clearInterval(this.botInt);
    if (this.countInt) clearInterval(this.countInt);

    this.stoppedBots = false;
    this.startedBots = true;

    this.botInt = setInterval(() => {
      if (this.stoppedBots || !this.server) return;
      const desiredBots = Math.max(
        1,
        Math.min(
          this.botAmount || config.facebookBotSettings.botAmount || 200,
          config.facebookBotSettings.maxBots || 5000
        )
      );
      let currentPool = this.getLivePoolCount();
      let spawnedThisTick = 0;

      while (
        currentPool < desiredBots &&
        spawnedThisTick < SPAWN_BATCH_PER_TICK
      ) {
        const minion = new Minion(this);
        this.bots.push(minion);
        currentPool++;
        spawnedThisTick++;
      }
    }, SPAWN_LOOP_MS);

    this.countInt = setInterval(() => {
      const poolCount = this.getLivePoolCount();
      const desiredBots = this.botAmount || config.facebookBotSettings.botAmount || 200;
      const aliveBots = this.bots.filter(
        (bot) => bot.ws?.readyState === WebSocket.OPEN && bot.isAlive
      ).length;
      const facebookBots = this.bots.filter(
        (bot) =>
          bot.ws?.readyState === WebSocket.OPEN &&
          bot.isAlive &&
          bot.facebookBots
      ).length;
      this.connectedBots = poolCount;
      this.ws?.send(
        buffers.sendBotCount(`${aliveBots}/${facebookBots}/${desiredBots}`)
      );
    }, COUNT_LOOP_MS);

    logger.info(`Client Starting Bots (target: ${this.botAmount}).`);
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
      this.connectedBots = 0;
      this.stoppedBots = true;
      this.startedBots = false;
      this.botTimeout.length = 0;
      this.ws?.send(Buffer.from([1]));
      logger.warn(`Client Bots Stopped!`);
    }
  }
}
