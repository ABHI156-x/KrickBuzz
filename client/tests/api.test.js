import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { apiRequest, ballBadgeClass, ballLabel } from "../src/api.js";

describe("client api & ball formatting helpers", () => {
  it("formats ball labels and badge classes", () => {
    assert.equal(ballLabel({ isWicket: true }), "W");
    assert.equal(ballBadgeClass({ isWicket: true }), "ball-badge b-w");
    assert.equal(ballLabel({ extraType: "wide", extras: 2 }), "2Wd");
    assert.equal(ballBadgeClass({ extraType: "wide" }), "ball-badge b-x");
    assert.equal(ballLabel({ extraType: "noball", runsBatter: 4, extras: 1 }), "5Nb");
    assert.equal(ballLabel({ runsBatter: 6, extras: 0 }), "6");
    assert.equal(ballBadgeClass({ runsBatter: 6 }), "ball-badge b-6");
    assert.equal(ballBadgeClass({ runsBatter: 4 }), "ball-badge b-4");
  });

  it("throws structured error with status from apiRequest", async () => {
    const m = mock.method(globalThis, "fetch", async () => ({
      ok: false,
      status: 422,
      async json() {
        return { detail: "Message blocked by moderation" };
      },
    }));
    try {
      await assert.rejects(
        () => apiRequest("/api/matches/demo/chat", { method: "POST", token: "t" }),
        (err) => err.status === 422 && err.message === "Message blocked by moderation"
      );
    } finally {
      m.mock.restore();
    }
  });
});
