import { describe, expect, it } from "vitest";
import {
  clampSeekTime,
  formatClock,
  nextPlaybackRate,
} from "~/lib/audio/player";

describe("audio player helpers", () => {
  it("formats clock values", () => {
    expect(formatClock(0)).toBe("0:00");
    expect(formatClock(59)).toBe("0:59");
    expect(formatClock(61)).toBe("1:01");
    expect(formatClock(3723)).toBe("1:02:03");
    expect(formatClock(Number.NaN)).toBe("0:00");
    expect(formatClock(-5)).toBe("0:00");
  });

  it("clamps seek targets", () => {
    expect(clampSeekTime(-10, 100)).toBe(0);
    expect(clampSeekTime(40, 100)).toBe(40);
    expect(clampSeekTime(200, 100)).toBe(100);
    expect(clampSeekTime(40, Number.NaN)).toBe(40);
    expect(clampSeekTime(Number.NaN, 100)).toBe(0);
  });

  it("cycles playback rates", () => {
    expect(nextPlaybackRate(1)).toBe(1.25);
    expect(nextPlaybackRate(1.25)).toBe(1.5);
    expect(nextPlaybackRate(1.5)).toBe(2);
    expect(nextPlaybackRate(2)).toBe(1);
  });
});
