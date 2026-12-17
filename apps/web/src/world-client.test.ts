import { createSeededWorld, tickWorld } from "@cantenary/engine";
import { describe, expect, it } from "vitest";
import { replayMissedCommittedStones } from "./world-client.js";

describe("WorldClient multi-commit gap recovery", () => {
  it("replays every missed committedStone in order when multiple commits occur during disconnect", () => {
    let world = createSeededWorld();
    const initialCount = world.count;
    world = tickWorld(world, "2026-12-18T00:10:00Z");
    world = tickWorld(world, "2026-12-18T00:20:00Z");
    world = tickWorld(world, "2026-12-18T00:30:00Z");

    const received: number[] = [];
    const newLastCount = replayMissedCommittedStones(
      world,
      initialCount,
      "2026-12-18T00:31:00Z",
      Date.parse("2026-12-18T00:31:00Z"),
      (payload, stone) => {
        expect(stone).toBeDefined();
        expect(stone!.tick).toBe(payload.count);
        received.push(payload.count);
      },
    );

    expect(received).toEqual([initialCount + 1, initialCount + 2, initialCount + 3]);
    expect(newLastCount).toBe(initialCount + 3);
  });
});
