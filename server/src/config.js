import "dotenv/config";
import crypto from "node:crypto";

export const config = {
  port: Number(process.env.PORT || 5000),
  clientOrigin: process.env.CLIENT_ORIGIN || "http://localhost:5173",
  mongodbUri:
    process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/krikbuzz",
  jwtSecret:
    process.env.JWT_SECRET || crypto.randomBytes(32).toString("hex"),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || "24h",
  adminEmail: (process.env.ADMIN_EMAIL || "admin@krikbuzz.local").toLowerCase(),
  adminPassword: process.env.ADMIN_PASSWORD || "krikbuzz-admin-2026",
  adminName: process.env.ADMIN_NAME || "Match Admin",
  autoSimulate: (process.env.AUTO_SIMULATE || "true").toLowerCase() === "true",
  simulatorIntervalMs: Number(process.env.SIMULATOR_INTERVAL_MS || 2500),
  geminiApiKey: process.env.GEMINI_API_KEY || "",
  geminiModel: process.env.GEMINI_MODEL || "gemini-2.0-flash",
  redisUrl: process.env.REDIS_URL || "",
  chatRateLimitCount: 5,
  chatRateLimitWindowMs: 10_000,
  validBuckets: ["0-5", "6-10", "11+"],
};
