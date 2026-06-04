import { describe, expect, it } from "vitest";
import { periodKey, workdaysBetween } from "../server/src/algorithms.js";

describe("workdaysBetween", () => {
  it("counts Monday through Friday and skips weekends", () => {
    expect(workdaysBetween("2026-06-01", "2026-06-07")).toEqual([
      "2026-06-01",
      "2026-06-02",
      "2026-06-03",
      "2026-06-04",
      "2026-06-05"
    ]);
  });

  it("keeps a one-day fallback for weekend-only ranges", () => {
    expect(workdaysBetween("2026-06-06", "2026-06-07")).toEqual(["2026-06-06"]);
  });
});

describe("periodKey", () => {
  it("formats week, month, and year buckets", () => {
    expect(periodKey("2026-06-04", "week")).toBe("2026-W23");
    expect(periodKey("2026-06-04", "month")).toBe("2026-06");
    expect(periodKey("2026-06-04", "year")).toBe("2026");
  });
});
