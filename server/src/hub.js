import { Server as SocketIOServer } from "socket.io";
import { WebSocketServer } from "ws";
import { createClient } from "redis";
import { createAdapter } from "@socket.io/redis-adapter";
import { config } from "./config.js";
import { Ball } from "./models.js";
import { serializeBall } from "./engine.js";

/**
 * Dual realtime hub:
 * 1. Socket.IO (for the React + Vite frontend, scales via @socket.io/redis-adapter)
 * 2. Native WebSocket at /ws?matchId=<id>&since=<seq> (satisfies the exact contract test)
 *
 * Both implement replay-safe buffering so reconnecting fans never miss or duplicate a ball.
 */
class MatchHub {
  constructor() {
    this.io = null;
    this.wss = null;
    this.wsRooms = new Map(); // matchId -> Set<{ ws, replaying, buffer, lastSeq }>
    this.redisPub = null;
    this.redisSub = null;
  }

  async attach(httpServer) {
    this.io = new SocketIOServer(httpServer, {
      cors: { origin: "*", methods: ["GET", "POST"] },
    });

    if (config.redisUrl) {
      try {
        this.redisPub = createClient({ url: config.redisUrl });
        this.redisSub = this.redisPub.duplicate();
        await Promise.all([this.redisPub.connect(), this.redisSub.connect()]);
        this.io.adapter(createAdapter(this.redisPub, this.redisSub));
        // Also fan out Redis messages to native /ws clients on this instance
        const wsSub = this.redisPub.duplicate();
        await wsSub.connect();
        await wsSub.pSubscribe("krikbuzz:ws:*", (raw, channel) => {
          const matchId = channel.slice("krikbuzz:ws:".length);
          this._broadcastWsLocal(matchId, JSON.parse(raw));
        });
        console.log("Redis adapter enabled for horizontal scaling");
      } catch (err) {
        console.warn("Redis unavailable, continuing single-instance:", err.message);
        this.redisPub = null;
        this.redisSub = null;
      }
    }

    // Socket.IO connection with replay
    this.io.on("connection", async (socket) => {
      const matchId = String(socket.handshake.query.matchId || "demo");
      const since = Math.max(0, Number(socket.handshake.query.since || 0));
      socket.join(`match:${matchId}`);

      const state = { replaying: true, buffer: [], lastSeq: since };
      socket.data.replay = state;

      try {
        const missed = await Ball.find({ matchId, seq: { $gt: since } })
          .sort({ seq: 1 })
          .lean();
        for (const doc of missed) {
          const b = serializeBall(doc);
          if (b.seq > state.lastSeq) {
            socket.emit("ball", b);
            state.lastSeq = b.seq;
          }
        }
        while (state.buffer.length) {
          const batch = state.buffer.splice(0, state.buffer.length);
          for (const { event, payload } of batch) {
            if (event === "ball") {
              if (payload.seq <= state.lastSeq) continue;
              state.lastSeq = payload.seq;
            }
            socket.emit(event, payload);
          }
        }
      } finally {
        state.replaying = false;
      }
    });

    // Native WebSocket at /ws?matchId=<id>&since=<seq>
    this.wss = new WebSocketServer({ noServer: true });
    httpServer.on("upgrade", (req, socket, head) => {
      const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
      if (url.pathname !== "/ws") return; // Let Socket.IO handle /socket.io
      this.wss.handleUpgrade(req, socket, head, (ws) => {
        this.wss.emit("connection", ws, url);
      });
    });

    this.wss.on("connection", async (ws, url) => {
      const matchId = url.searchParams.get("matchId") || "demo";
      const since = Math.max(0, Number(url.searchParams.get("since") || 0));
      const client = { ws, matchId, replaying: true, buffer: [], lastSeq: since };

      if (!this.wsRooms.has(matchId)) this.wsRooms.set(matchId, new Set());
      this.wsRooms.get(matchId).add(client);

      const cleanup = () => {
        const room = this.wsRooms.get(matchId);
        if (room) {
          room.delete(client);
          if (room.size === 0) this.wsRooms.delete(matchId);
        }
      };
      ws.on("close", cleanup);
      ws.on("error", cleanup);

      try {
        const missed = await Ball.find({ matchId, seq: { $gt: since } })
          .sort({ seq: 1 })
          .lean();
        for (const doc of missed) {
          const b = serializeBall(doc);
          if (b.seq > client.lastSeq) {
            this._sendWs(client, b);
            client.lastSeq = b.seq;
          }
        }
        while (client.buffer.length) {
          const batch = client.buffer.splice(0, client.buffer.length);
          for (const payload of batch) {
            if (payload.type === "ball") {
              if (payload.seq <= client.lastSeq) continue;
              client.lastSeq = payload.seq;
            }
            this._sendWs(client, payload);
          }
        }
      } finally {
        client.replaying = false;
      }
    });
  }

  _sendWs(client, payload) {
    if (client.ws.readyState === 1) {
      client.ws.send(JSON.stringify(payload));
    }
  }

  _broadcastWsLocal(matchId, payload) {
    const room = this.wsRooms.get(matchId);
    if (!room) return;
    for (const client of room) {
      if (client.replaying) {
        client.buffer.push(payload);
      } else {
        if (payload.type === "ball") {
          if (payload.seq <= client.lastSeq) continue;
          client.lastSeq = payload.seq;
        }
        this._sendWs(client, payload);
      }
    }
  }

  async publish(matchId, event, payload) {
    // 1. Socket.IO room (automatically distributed across nodes if Redis adapter is active)
    if (this.io) {
      const room = this.io.to(`match:${matchId}`);
      const sockets = await room.fetchSockets().catch(() => []);
      for (const s of sockets) {
        const r = s.data?.replay;
        if (r?.replaying) {
          r.buffer.push({ event, payload });
        } else {
          if (event === "ball" && r) {
            if (payload.seq <= r.lastSeq) continue;
            r.lastSeq = payload.seq;
          }
          s.emit(event, payload);
        }
      }
    }

    // 2. Native /ws clients (direct or via Redis pub/sub)
    if (this.redisPub) {
      try {
        await this.redisPub.publish(`krikbuzz:ws:${matchId}`, JSON.stringify(payload));
        return;
      } catch {
        // Fallback local
      }
    }
    this._broadcastWsLocal(matchId, payload);
  }
}

export const hub = new MatchHub();
