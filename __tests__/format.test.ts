import { describe, expect, it } from "vitest";

import { countOf, formatBytes, formatPercent, shouldUseColor } from "../src/format";

describe("formatBytes", () => {
  it.each([
    [0, "0 B"],
    [999, "999 B"],
    [1000, "1.0 kB"],
    [1500, "1.5 kB"],
    [99_949, "99.9 kB"],
    [999_499, "999 kB"],
    [999_500, "1.0 MB"],
    [123_456_789, "123 MB"],
    [1_500_000_000, "1.5 GB"],
    [2_000_000_000_000_000, "2000 TB"],
  ])("formats %i bytes as %s", (bytes, expected) => {
    expect(formatBytes(bytes)).toBe(expected);
  });

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])("rejects %d", (bytes) => {
    expect(() => formatBytes(bytes)).toThrow(RangeError);
  });
});

describe("formatPercent", () => {
  it.each([
    [0, "0.0%"],
    [0.0004, "<0.1%"],
    [0.0005, "0.1%"],
    [0.183, "18.3%"],
    [1, "100.0%"],
  ])("formats %d as %s", (fraction, expected) => {
    expect(formatPercent(fraction)).toBe(expected);
  });
});

describe("shouldUseColor", () => {
  it("uses colors in a terminal by default", () => {
    expect(shouldUseColor(undefined, {}, true)).toBe(true);
  });

  it("skips colors when output is piped", () => {
    expect(shouldUseColor(undefined, {}, false)).toBe(false);
  });

  it("respects NO_COLOR, but only when it is not empty", () => {
    expect(shouldUseColor(undefined, { NO_COLOR: "1" }, true)).toBe(false);
    expect(shouldUseColor(undefined, { NO_COLOR: "" }, true)).toBe(true);
  });

  it("lets FORCE_COLOR override NO_COLOR and piping", () => {
    expect(shouldUseColor(undefined, { FORCE_COLOR: "1", NO_COLOR: "1" }, false)).toBe(true);
    expect(shouldUseColor(undefined, { FORCE_COLOR: "0" }, true)).toBe(false);
  });

  it("lets the --color / --no-color flag win over everything", () => {
    expect(shouldUseColor(true, { NO_COLOR: "1" }, false)).toBe(true);
    expect(shouldUseColor(false, { FORCE_COLOR: "1" }, true)).toBe(false);
  });
});

describe("countOf", () => {
  it("uses the singular only for exactly one", () => {
    expect(countOf(1, "package")).toBe("1 package");
    expect(countOf(0, "package")).toBe("0 packages");
    expect(countOf(2, "dependency", "dependencies")).toBe("2 dependencies");
  });
});
