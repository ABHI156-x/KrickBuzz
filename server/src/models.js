import mongoose from "mongoose";

const userSchema = new mongoose.Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    passwordHash: { type: String, required: true },
    role: { type: String, enum: ["fan", "admin"], default: "fan" },
  },
  { timestamps: true }
);

const matchSchema = new mongoose.Schema(
  {
    matchId: { type: String, required: true, unique: true },
    title: { type: String, required: true },
    format: { type: String, default: "T20" },
    venue: { type: String, required: true },
    teamA: { type: String, required: true },
    teamAShort: { type: String, required: true },
    teamB: { type: String, required: true },
    teamBShort: { type: String, required: true },
    oversLimit: { type: Number, default: 20 },
    status: { type: String, enum: ["live", "completed"], default: "live" },
    innings: { type: Number, default: 1 },
    target: { type: Number, default: null },
    resultText: { type: String, default: null },
    tossText: { type: String, default: "" },
    seqCounter: { type: Number, default: 0 },
    simLockOwner: { type: String, default: null },
    simLockUntil: { type: Date, default: null },
  },
  { timestamps: true }
);

const ballSchema = new mongoose.Schema(
  {
    matchId: { type: String, required: true, index: true },
    seq: { type: Number, required: true },
    innings: { type: Number, required: true },
    over: { type: Number, required: true },
    ball: { type: Number, required: true },
    isLegal: { type: Boolean, default: true },
    battingTeam: { type: String, required: true },
    bowlingTeam: { type: String, required: true },
    batsman: { type: String, required: true },
    nonStriker: { type: String, required: true },
    bowler: { type: String, required: true },
    runsBatter: { type: Number, default: 0 },
    extras: { type: Number, default: 0 },
    extraType: { type: String, enum: ["wide", "noball", null], default: null },
    isWicket: { type: Boolean, default: false },
    wicketType: { type: String, default: null },
    dismissedBatter: { type: String, default: null },
    commentary: { type: String, default: "" },
  },
  { timestamps: true }
);
ballSchema.index({ matchId: 1, seq: 1 }, { unique: true });
ballSchema.index({ matchId: 1, innings: 1, over: 1 });

const predictionSchema = new mongoose.Schema(
  {
    matchId: { type: String, required: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    userName: { type: String, required: true },
    innings: { type: Number, required: true },
    over: { type: Number, required: true },
    bucket: { type: String, enum: ["0-5", "6-10", "11+"], required: true },
    status: { type: String, enum: ["pending", "scored"], default: "pending" },
    actualRuns: { type: Number, default: null },
    pointsAwarded: { type: Number, default: null },
  },
  { timestamps: true }
);
predictionSchema.index(
  { matchId: 1, userId: 1, innings: 1, over: 1 },
  { unique: true }
);

const chatMessageSchema = new mongoose.Schema(
  {
    matchId: { type: String, required: true, index: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    userName: { type: String, required: true },
    text: { type: String, required: true },
  },
  { timestamps: true }
);

const inningsSummarySchema = new mongoose.Schema(
  {
    matchId: { type: String, required: true },
    innings: { type: Number, required: true },
    summary: { type: String, required: true },
    highlights: [{ type: String }],
  },
  { timestamps: true }
);
inningsSummarySchema.index({ matchId: 1, innings: 1 }, { unique: true });

export const User = mongoose.model("User", userSchema);
export const Match = mongoose.model("Match", matchSchema);
export const Ball = mongoose.model("Ball", ballSchema);
export const Prediction = mongoose.model("Prediction", predictionSchema);
export const ChatMessage = mongoose.model("ChatMessage", chatMessageSchema);
export const InningsSummary = mongoose.model("InningsSummary", inningsSummarySchema);
