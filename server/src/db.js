import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import { config } from "./config.js";
import { Match, User } from "./models.js";

export async function connectDB() {
  mongoose.set("strictQuery", true);
  await mongoose.connect(config.mongodbUri, {
    maxPoolSize: 20,
    serverSelectionTimeoutMS: 8000,
  });
  console.log("Connected to MongoDB");
  await seedDemoMatch();
  await seedAdminUser();
}

async function seedDemoMatch() {
  const existing = await Match.findOne({ matchId: "demo" }).lean();
  if (!existing) {
    await Match.create({
      matchId: "demo",
      title: "Mumbai Strikers vs Bengaluru Royals",
      format: "T20",
      venue: "Wankhede Stadium, Mumbai",
      teamA: "Mumbai Strikers",
      teamAShort: "MUM",
      teamB: "Bengaluru Royals",
      teamBShort: "BLR",
      oversLimit: 20,
      status: "live",
      innings: 1,
      target: null,
      resultText: null,
      tossText: "Mumbai Strikers won the toss and elected to bat",
      seqCounter: 0,
    });
  }
}

async function seedAdminUser() {
  const existing = await User.findOne({ email: config.adminEmail }).lean();
  if (!existing) {
    const passwordHash = await bcrypt.hash(config.adminPassword, 10);
    await User.create({
      email: config.adminEmail,
      name: config.adminName,
      passwordHash,
      role: "admin",
    });
  }
}
