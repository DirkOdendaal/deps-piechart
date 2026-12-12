import { describe, expect, it } from "vitest";

import {
  drawnShares,
  fitWidth,
  groupSlices,
  minVisibleShare,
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

describe("slices too small to draw (issue #1)", () => {
  // The parts of "next" from the issue's screenshot: fewer than --slices, so none were grouped,
  // and the smallest ones got no cells on the pie at all.
  const nextParts = [
    { label: "next (own files)", size: 192_000_000 },
    { label: "@next/swc-win32-x64-msvc", size: 110_000_000 },
    { label: "@img/sharp-win32-x64", size: 19_800_000 },
    { label: "styled-jsx", size: 1_000_000 },
    { label: "sharp", size: 962_000 },
    { label: "postcss", size: 216_000 },
    { label: "@img/colour", size: 73_300 },
    { label: "@next/env", size: 11_900 },
  ];
  const radius = 20;

  it("draws every slice in the legend on the pie, without colors", () => {
    const slices = groupSlices(nextParts, 12, { radius, color: false });
    const pie = renderPie(slices, { radius, color: false }).join("\n");
    // Without colors, each legend row starts with two of its slice's fill characters.
    const fills = renderLegend(slices, { color: false }).map((row) => row[0]);

    for (const fill of fills) {
      expect(pie).toContain(fill);
    }
  });

  it("draws every slice in the legend on the pie, with colors", () => {
    const slices = groupSlices(nextParts, 12, { radius, color: true });
    const pie = renderPie(slices, { radius, color: true }).join("\n");
    // eslint-disable-next-line no-control-regex -- matching ANSI escape codes is the point
    const drawn = new Set(Array.from(pie.matchAll(/\u001B\[[34]8;5;(\d+)m/g), (match) => match[1]));
    // With colors, each legend row starts with its slice's color code.
    const colors = renderLegend(slices, { color: true }).map(
      // eslint-disable-next-line no-control-regex -- matching ANSI escape codes is the point
      (row) => /^\u001B\[38;5;(\d+)m/.exec(row)?.[1],
    );

    for (const color of colors) {
      expect(drawn).toContain(color);
    }
  });

  it("groups the slices too small to draw into 'other'", () => {
    const slices = groupSlices(nextParts, 12, { radius, color: true });

    expect(slices.map((slice) => slice.label)).toEqual([
      "next (own files)",
      "@next/swc-win32-x64-msvc",
      "@img/sharp-win32-x64",
      "other (5 packages)",
    ]);
    expect(slices[3]?.children?.map((slice) => slice.label)).toEqual([
      "styled-jsx",
      "sharp",
      "postcss",
      "@img/colour",
      "@next/env",
    ]);
  });
});

describe("minVisibleShare", () => {
  it("is smaller for a bigger pie, and with colors, which have twice the pixels", () => {
    expect(minVisibleShare(20, true)).toBeLessThan(minVisibleShare(8, true));
    expect(minVisibleShare(8, true)).toBeCloseTo(minVisibleShare(8, false) / 2);
  });

  it.each([true, false])("is always enough to show a slice (colors: %s)", (color) => {
    for (let radius = 3; radius <= 20; radius++) {
      const share = minVisibleShare(radius, color);

      // The thin slice comes after a big one, so it lands at every angle round the pie.
      for (let start = 0; start < 1 - share; start += 0.01) {
        const slices = [
          { label: "before", size: start },
          { label: "thin", size: share },
          { label: "after", size: 1 - start - share },
        ];
        const pie = renderPie(slices, { radius, color }).join("\n");

        // The thin slice is the second one: "@" without colors, palette color 208 with them.
        expect(pie, `radius ${radius}, starting at ${start}`).toContain(color ? ";208m" : "@");
      }
    }
  });
});

describe("groupSlices by size", () => {
  const chart = { radius: 10, color: true }; // Smallest share that shows: about 1.6%.

  it("keeps a single slice that is too small, rather than making an 'other' of one", () => {
    const slices = groupSlices(
      [
        { label: "a", size: 90 },
        { label: "b", size: 9.5 },
        { label: "c", size: 0.5 },
      ],
      12,
      chart,
    );

    expect(slices.map((slice) => slice.label)).toEqual(["a", "b", "c"]);
  });

  it("adds slices that are too small to an 'other' made for the slice limit", () => {
    const slices = groupSlices(
      [
        { label: "a", size: 50 },
        { label: "b", size: 47 },
        { label: "c", size: 1 },
        { label: "d", size: 1 },
        { label: "e", size: 1 },
      ],
      4,
      chart,
    );

    expect(slices.map((slice) => slice.label)).toEqual(["a", "b", "other (3 packages)"]);
    expect(slices[2]?.size).toBe(3);
  });

  it("always keeps the largest slice, even when every slice is too small", () => {
    const items = Array.from({ length: 12 }, (_, index) => ({ label: `${index}`, size: 1 }));
    const slices = groupSlices(items, 12, { radius: 3, color: false });

    expect(slices.map((slice) => slice.label)).toEqual(["0", "other (11 packages)"]);
  });

  it("groups nothing by size without the chart's size", () => {
    const items = [
      { label: "a", size: 1000 },
      { label: "b", size: 1 },
      { label: "c", size: 1 },
    ];

    expect(groupSlices(items, 12)).toHaveLength(3);
  });
});

describe("drawnShares", () => {
  const sum = (shares: ReadonlyArray<number>): number => shares.reduce((a, b) => a + b, 0);

  it("draws slices at their real share when all are big enough", () => {
    const shares = drawnShares(
      [
        { label: "a", size: 3 },
        { label: "b", size: 1 },
      ],
      0.1,
    );

    expect(shares).toEqual([0.75, 0.25]);
  });

  it("widens a small slice and keeps the others in proportion to each other", () => {
    const shares = drawnShares(
      [
        { label: "a", size: 600 },
        { label: "b", size: 399 },
        { label: "tiny", size: 1 },
      ],
      0.05,
    );

    expect(shares[2]).toBe(0.05);
    expect((shares[0] ?? 0) / (shares[1] ?? 1)).toBeCloseTo(600 / 399);
    expect(sum(shares)).toBeCloseTo(1);
  });

  it("widens a slice that only falls short once another has been widened", () => {
    // Widening "tiny" to 10% shrinks "small" from 10.5% to about 9.5%, so it is widened too.
    const shares = drawnShares(
      [
        { label: "big", size: 895 },
        { label: "small", size: 105 },
        { label: "tiny", size: 0 },
      ],
      0.1,
    );

    expect(shares.slice(1)).toEqual([0.1, 0.1]);
    expect(shares[0]).toBeCloseTo(0.8);
  });

  it("draws every slice the same size when there is no room to widen them all", () => {
    const shares = drawnShares(
      [
        { label: "a", size: 10 },
        { label: "b", size: 1 },
        { label: "c", size: 1 },
      ],
      0.5,
    );

    expect(shares[0]).toBeCloseTo(1 / 3);
    expect(sum(shares)).toBeCloseTo(1);
  });

  it("draws empty slices the same size", () => {
    const shares = drawnShares(
      [
        { label: "a", size: 0 },
        { label: "b", size: 0 },
      ],
      0.1,
    );

    expect(shares).toEqual([0.5, 0.5]);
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
