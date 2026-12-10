import { describe, expect, it } from "vitest";

import {
  fitWidth,
  groupSlices,
  renderChart,
  renderLegend,
  renderPie,
  visibleWidth,
} from "../src/pie";

const plain = { radius: 4, color: false };

/** Removes ANSI color codes, leaving the characters as they appear on screen. */
// eslint-disable-next-line no-control-regex -- matching ANSI escape codes is the point
const stripAnsi = (text: string): string => text.replace(/\u001B\[[0-9;]*m/g, "");

describe("groupSlices", () => {
  it("sorts slices largest first and keeps them all when under the limit", () => {
    const slices = groupSlices(
      [
        { label: "a", size: 1 },
        { label: "b", size: 3 },
        { label: "c", size: 2 },
      ],
      3,
    );

    expect(slices.map((slice) => slice.label)).toEqual(["b", "c", "a"]);
  });

  it("groups the smallest slices into one 'other' slice that keeps them", () => {
    const slices = groupSlices(
      [
        { label: "a", size: 50 },
        { label: "b", size: 30 },
        { label: "c", size: 10 },
        { label: "d", size: 5 },
        { label: "e", size: 5 },
      ],
      3,
    );

    expect(slices).toEqual([
      { label: "a", size: 50 },
      { label: "b", size: 30 },
      {
        label: "other (3 packages)",
        size: 20,
        children: [
          { label: "c", size: 10 },
          { label: "d", size: 5 },
          { label: "e", size: 5 },
        ],
        other: true,
        title: "other: the smaller slices",
      },
    ]);
    expect(slices[0]?.other).toBeUndefined();
  });

  it("rejects a limit below 2", () => {
    expect(() => groupSlices([], 1)).toThrow(RangeError);
  });
});

describe("renderPie", () => {
  it("is 2 × radius rows tall and 4 × radius columns wide", () => {
    const rows = renderPie([{ label: "a", size: 1 }], plain);

    expect(rows).toHaveLength(8);
    rows.forEach((row) => expect(row).toHaveLength(16));
  });

  it("fills a circle and leaves the corners empty", () => {
    const rows = renderPie([{ label: "a", size: 1 }], plain);

    expect(rows[0]?.[0]).toBe(" ");
    expect(rows[3]).toBe("#".repeat(16));
  });

  it("starts at 12 o'clock and runs clockwise", () => {
    const rows = renderPie(
      [
        { label: "right", size: 1 },
        { label: "left", size: 1 },
      ],
      plain,
    );

    // Two equal slices: the first takes the right half, the second the left half.
    expect(rows[3]).toBe("@".repeat(8) + "#".repeat(8));
  });

  it("draws the 'other' slice with dots", () => {
    const rows = renderPie(
      [
        { label: "a", size: 1 },
        { label: "other (2 packages)", size: 1, children: [], other: true },
      ],
      plain,
    );

    expect(rows[3]).toBe(".".repeat(8) + "#".repeat(8));
  });

  it("uses colored blocks from the 256-color palette when colors are on", () => {
    const rows = renderPie([{ label: "a", size: 1 }], { radius: 4, color: true });

    expect(rows[3]).toContain("\u001B[38;5;39m");
    expect(rows[3]).toContain("█");
    expect(visibleWidth(rows[3] ?? "")).toBe(16);
  });

  it("reserves a margin around the pie", () => {
    const rows = renderPie([{ label: "a", size: 1 }], { ...plain, margin: 2 });

    expect(rows).toHaveLength(12);
    expect(rows[0]?.trim()).toBe("");
    expect(rows[1]?.trim()).toBe("");
  });

  it("grows a slice outward without changing its angle", () => {
    const halves = [
      { label: "right", size: 1 },
      { label: "left", size: 1 },
    ];
    const rows = renderPie(halves, { ...plain, margin: 2, grow: [2, 0] });

    // Row 1 is outside the normal radius: only the grown right half reaches it.
    expect(rows[1]).toContain("#");
    expect(rows[1]).not.toContain("@");
    expect(rows[1]?.indexOf("#")).toBeGreaterThanOrEqual(12);
    // Through the middle, both halves are still there.
    expect(rows[5]).toContain("@");
    expect(rows[5]).toContain("#");
  });

  it("uses half blocks on the edge when colors are on, for twice the vertical resolution", () => {
    const rows = renderPie([{ label: "a", size: 1 }], { radius: 4, color: true });
    const plainRows = rows.map(stripAnsi);

    // Top row: some cells only have their lower half inside the circle; bottom row: upper half.
    expect(plainRows[0]).toContain("▄");
    expect(plainRows[7]).toContain("▀");
    expect(plainRows[0]).toHaveLength(16);
  });

  it("shows two slices in one cell where a slice edge crosses it", () => {
    const thirds = [
      { label: "a", size: 1 },
      { label: "b", size: 1 },
      { label: "c", size: 1 },
    ];
    const rows = renderPie(thirds, { radius: 6, color: true });

    // A text color plus a background color in one cell: the top half and the bottom half.
    // eslint-disable-next-line no-control-regex -- matching ANSI escape codes is the point
    expect(rows.some((row) => /\u001B\[38;5;\d+m\u001B\[48;5;\d+m▀/.test(row))).toBe(true);
  });

  it("leaves a hole in the middle for a donut", () => {
    const rows = renderPie([{ label: "a", size: 1 }], { ...plain, hole: 2 });

    expect(rows[3]).toBe("####        ####");
    expect(rows[0]?.trim()).not.toBe("");
  });

  it("draws nothing when every slice is empty", () => {
    expect(renderPie([{ label: "a", size: 0 }], plain)).toEqual([]);
  });
});

describe("renderLegend", () => {
  it("lines up names, sizes and percentages", () => {
    const legend = renderLegend(
      [
        { label: "typescript", size: 3_000_000 },
        { label: "ms", size: 1_000_000 },
      ],
      { color: false },
    );

    expect(legend).toEqual(["## typescript  3.0 MB  75.0%", "@@ ms          1.0 MB  25.0%"]);
  });

  it("adds a share-of-everything column inside 'other'", () => {
    const legend = renderLegend(
      [
        { label: "katex", size: 3_000_000 },
        { label: "ms", size: 1_000_000 },
      ],
      { color: false, grandTotal: 40_000_000 },
    );

    expect(legend).toEqual([
      "## katex  3.0 MB  75.0%  7.5% of all",
      "@@ ms     1.0 MB  25.0%  2.5% of all",
    ]);
  });

  it("marks the selected row", () => {
    const legend = renderLegend(
      [
        { label: "a", size: 1 },
        { label: "b", size: 1 },
      ],
      { color: false, selected: 1 },
    );

    expect(legend).toEqual(["  ## a  1 B  50.0%", "> @@ b  1 B  50.0%"]);
  });

  it("shows the selected row in inverse video when colors are on", () => {
    const legend = renderLegend([{ label: "a", size: 1 }], { color: true, selected: 0 });

    expect(legend[0]).toContain("\u001B[7ma  1 B  100.0%\u001B[27m");
  });
});

describe("renderChart", () => {
  const slices = [
    { label: "a", size: 2 },
    { label: "b", size: 1 },
  ];

  it("puts the pie on the left and the legend on the right when it fits", () => {
    const lines = renderChart(slices, { ...plain, width: 80 });

    expect(lines).toHaveLength(8);
    // The legend is centered beside the pie: rows 3 and 4 of 8.
    expect(lines[3]).toMatch(/^[#@]+ {3}## a {2}/);
    expect(lines[4]).toMatch(/^[#@]+ {3}@@ b {2}/);
    // The legend starts in the same column on every row, past the pie.
    expect(lines[3]?.indexOf("## a")).toBe(lines[4]?.indexOf("@@ b"));
  });

  it("keeps the pie in the same place however long the names are", () => {
    const short = renderChart(slices, { ...plain, width: 120 });
    const long = renderChart(
      [
        { label: "a-much-longer-package-name", size: 2 },
        { label: "b", size: 1 },
      ],
      { ...plain, width: 120 },
    );
    const pieOf = (lines: Array<string>): Array<string> =>
      lines.map((line) => line.slice(0, plain.radius * 4));

    expect(pieOf(long)).toEqual(pieOf(short));
  });

  it("puts the pie above the legend when the terminal is narrow", () => {
    const lines = renderChart(slices, { ...plain, width: 20 });

    expect(lines).toHaveLength(8 + 1 + 2);
    expect(lines[4]).toMatch(/^[#@]+$/);
    expect(lines[8]).toBe("");
    expect(lines[9]).toMatch(/^## a/);
    expect(lines[10]).toMatch(/^@@ b/);
  });
});

describe("fitWidth", () => {
  it("leaves a line that fits alone", () => {
    expect(fitWidth("abc", 3)).toBe("abc");
  });

  it("cuts a line that is too long and ends it with an ellipsis", () => {
    expect(fitWidth("abcdef", 4)).toBe("abc…");
  });

  it("keeps color codes, does not count them, and resets styles after a cut", () => {
    const line = "\u001B[7mabcdef\u001B[27m";

    expect(fitWidth(line, 6)).toBe(line);
    expect(fitWidth(line, 4)).toBe("\u001B[7mabc…\u001B[0m");
  });
});

describe("edge cases", () => {
  it("cuts a line to nothing at width 0", () => {
    expect(fitWidth("abc", 0)).toBe("");
  });

  it("shows 0% for slices of an empty chart", () => {
    expect(renderLegend([{ label: "a", size: 0 }], { color: false })).toEqual(["## a  0 B  0.0%"]);
  });

  it("draws the heading in bold when colors are on", () => {
    const lines = renderChart([{ label: "a", size: 1 }], {
      ...plain,
      color: true,
      title: "Heading",
      width: 80,
    });

    expect(lines.join("\n")).toContain("\u001B[1mHeading\u001B[22m");
  });

  it("puts a legend taller than the pie beside it, with nothing under the pie", () => {
    const many = Array.from({ length: 10 }, (_, index) => ({ label: `p${index}`, size: 1 }));
    const lines = renderChart(many, { radius: 3, color: false, width: 80 });

    // A radius-3 pie is 6 rows; the legend's 10 rows continue below it, past the pie's column.
    expect(lines).toHaveLength(10);
    expect(lines.at(-1)).toMatch(/^ {15}\S\S p9/);
  });
});
