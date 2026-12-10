import { setTimeout as sleep } from "node:timers/promises";

import { describe, expect, it } from "vitest";

import {
  DEFAULT_GROW,
  MAX_GROW,
  describeSlice,
  fitRadius,
  frameUpdate,
  keyHint,
  runInteractive,
  shouldRunInteractive,
  stepGrowth,
} from "../src/interactive";
import { groupSlices } from "../src/pie";
import { FakeInput, FakeOutput, replay } from "./helpers/terminal";

const slices = [
  { label: "typescript", size: 3_000_000 },
  { label: "ms", size: 1_000_000 },
];

describe("shouldRunInteractive", () => {
  it("is on by default in a terminal", () => {
    expect(shouldRunInteractive({}, {}, true, true)).toBe(true);
  });

  it.each([
    ["--no-interactive", { interactive: false }],
    ["--static", { static: true }],
    ["--json", { json: true }],
  ])("turns off with %s", (_flag, flags) => {
    expect(shouldRunInteractive(flags, {}, true, true)).toBe(false);
  });

  it("turns off in CI", () => {
    expect(shouldRunInteractive({}, { CI: "true" }, true, true)).toBe(false);
    expect(shouldRunInteractive({}, { CI: "false" }, true, true)).toBe(true);
  });

  it("turns off when input or output is not a terminal", () => {
    expect(shouldRunInteractive({}, {}, false, true)).toBe(false);
    expect(shouldRunInteractive({}, {}, true, false)).toBe(false);
  });
});

describe("stepGrowth", () => {
  it("grows the selected slice and shrinks the others, one step at a time", () => {
    const growth = [0, 2];

    expect(stepGrowth(growth, 0, 2)).toBe(true);
    expect(growth).toEqual([0.5, 1.5]);
  });

  it("grows only as far as the chosen amount", () => {
    const growth = [0, 0];

    while (stepGrowth(growth, 0, DEFAULT_GROW));

    expect(growth).toEqual([DEFAULT_GROW, 0]);
  });

  it("reports when the animation has finished", () => {
    const growth = [MAX_GROW, 0];

    expect(stepGrowth(growth, 0, MAX_GROW)).toBe(false);
  });
});

describe("describeSlice", () => {
  it("shows the name, size and share of the selected slice", () => {
    expect(describeSlice(slices, 1)).toBe("ms: 1.0 MB (25.0% of the total)");
  });

  it("gives the share of 'other' and of everything inside 'other'", () => {
    expect(describeSlice(slices, 1, 10_000_000)).toBe(
      "ms: 1.0 MB (25.0% of other, 10.0% of the total)",
    );
  });

  it("is empty when the selected index is out of range", () => {
    expect(describeSlice(slices, 5)).toBe("");
  });

  it("names the opened slice without its count, and adds the slice's note", () => {
    const parts = [
      { label: "a", size: 3 },
      { label: "b", size: 1, note: "used by x, y" },
    ];

    expect(describeSlice(parts, 1, 8, "shared (2 packages)")).toBe(
      "b: 1 B (25.0% of shared, 12.5% of the total) · used by x, y",
    );
  });
});

describe("frameUpdate", () => {
  it("draws every line of the first frame", () => {
    expect(replay(frameUpdate([], ["a", "b"]))).toBe("a\nb");
  });

  it("rewrites only the lines that changed, without clearing them first", () => {
    const update = frameUpdate(["same", "old"], ["same", "new"]);

    expect(update).not.toContain("same");
    expect(update).toContain("\u001B[2;1Hnew\u001B[K"); // at its row, then clear what is left
    expect(update).not.toContain("\u001B[2K"); // never blanks a whole line
    expect(replay(frameUpdate([], ["same", "old"]) + update)).toBe("same\nnew");
  });

  it("clears leftover lines when the new frame is shorter", () => {
    const screen = replay(frameUpdate([], ["a", "b", "c"]) + frameUpdate(["a", "b", "c"], ["a"]));

    expect(screen).toBe("a\n");
  });

  it("wraps each frame in synchronized-output codes", () => {
    const update = frameUpdate([], ["a"]);

    expect(update.startsWith("\u001B[?2026h")).toBe(true);
    expect(update.endsWith("\u001B[?2026l")).toBe(true);
  });
});

describe("fitRadius", () => {
  const height = (radius: number): number => radius * 2;

  it("keeps the requested radius when it fits or the size is unknown", () => {
    expect(fitRadius(8, { rows: 40, columns: 80 }, height)).toBe(8);
    expect(fitRadius(20, {}, height)).toBe(20);
  });

  it("shrinks the radius until the frame fits the window's height", () => {
    // 2 × radius + 6 lines around the chart must fit in 30 rows.
    expect(fitRadius(20, { rows: 30 }, height)).toBe(12);
  });

  it("shrinks the radius until the pie fits the window's width", () => {
    // (radius + 1 row to grow) × 4 columns must fit in 52 columns.
    expect(fitRadius(20, { rows: 100, columns: 52 }, height, 1)).toBe(12);
  });

  it("never goes below the smallest radius", () => {
    expect(fitRadius(20, { rows: 5, columns: 5 }, height)).toBe(3);
  });
});

describe("keyHint", () => {
  it("only lists the keys that do something", () => {
    expect(keyHint(false, false)).toBe("↑/↓ select · q quit");
    expect(keyHint(true, true)).toBe("↑/↓ select · enter open · ←/esc back · q quit");
  });
});

describe("runInteractive", () => {
  it("moves the selection with the arrow keys and restores the terminal on quit", async () => {
    const input = new FakeInput();
    const output = new FakeOutput();
    const done = runInteractive({
      slices,
      maxSlices: 8,
      radius: 3,
      color: false,
      header: "2 packages",
      input,
      output,
      frameMs: 1,
    });

    expect(output.screen()).toContain("> ## typescript");

    input.press("\u001B[B"); // down arrow
    await sleep(30);
    expect(output.screen()).toContain("> @@ ms");
    expect(output.screen()).toContain("  ## typescript");
    expect(output.screen()).toContain("ms: 1.0 MB (25.0% of the total)");

    input.press("q");
    await done;

    expect(input.rawModes).toEqual([true, false]);
    expect(output.written).toContain("\u001B[?1049l\u001B[?25h"); // normal screen, cursor back

    // The last chart stays on the normal screen, without the key hint.
    const after = output.screen();

    expect(after).toContain("> @@ ms");
    expect(after).not.toContain("q quit");
  });

  it("shrinks the pie to fit a narrow window", async () => {
    const input = new FakeInput();
    const output = new FakeOutput();

    output.columns = 40;

    const done = runInteractive({
      slices,
      maxSlices: 8,
      radius: 12,
      color: false,
      header: "2 packages",
      input,
      output,
      frameMs: 1,
    });

    await sleep(30);

    const screen = output.screen();

    // At radius 12 the pie would need 52 columns and be cut off with "…"; it shrinks to fit.
    expect(screen).toMatch(/^ *[#@]+$/m);
    expect(screen).not.toContain("…");

    input.press("q");
    await done;
  });

  it("redraws cleanly at the new size when the window is resized", async () => {
    const input = new FakeInput();
    const output = new FakeOutput();
    const done = runInteractive({
      slices,
      maxSlices: 8,
      radius: 3,
      color: false,
      header: "2 packages, 4.0 MB in /a/rather/long/path/to/some/project/node_modules",
      input,
      output,
      frameMs: 1,
    });

    await sleep(30);
    output.columns = 30;
    output.emit("resize");
    await sleep(30);

    const lines = output.screen().split("\n");

    expect(lines[0]).toBe("2 packages, 4.0 MB in /a/rath…"); // 29 characters and the "…"
    expect(lines.filter((line) => line.startsWith("2 packages"))).toHaveLength(1);
    expect(Math.max(...lines.map((line) => line.length))).toBeLessThanOrEqual(30);

    input.press("q");
    await done;
  });

  it("does not move past the first or last row", async () => {
    const input = new FakeInput();
    const output = new FakeOutput();
    const done = runInteractive({
      slices,
      maxSlices: 8,
      radius: 3,
      color: false,
      header: "",
      input,
      output,
      frameMs: 1,
    });

    // Let the opening animation (the first slice growing) finish; Windows timers tick every ~15 ms.
    await sleep(150);
    const before = output.written;

    input.press("\u001B[A"); // up arrow on the first row
    await sleep(50);
    expect(output.written).toBe(before);

    input.press("\u001B"); // escape quits too
    await done;
  });

  it("opens 'other' with enter and goes back with the left arrow or escape", async () => {
    const input = new FakeInput();
    const output = new FakeOutput();
    const grouped = groupSlices(
      [
        { label: "big", size: 50 },
        { label: "mid", size: 30 },
        { label: "c", size: 10 },
        { label: "d", size: 6 },
        { label: "e", size: 4 },
      ],
      3,
    );
    const done = runInteractive({
      slices: grouped,
      maxSlices: 3,
      radius: 3,
      color: false,
      header: "5 packages",
      input,
      output,
      frameMs: 1,
    });

    /** Presses a key, waits for the screen to update, and returns what the screen shows. */
    const pressAndRead = async (sequence: string, waitMs = 30): Promise<string> => {
      input.press(sequence);
      await sleep(waitMs);

      return output.screen();
    };

    const atOther = await pressAndRead("\u001B[F"); // End key

    expect(atOther).toContain("> .. other (3 packages)");
    expect(atOther).toContain("enter open");

    const inside = await pressAndRead("\r");

    expect(inside).toContain("all packages › other (3 packages) · 20 B");
    expect(inside).toContain("> ## c  10 B  50.0%  10.0% of all");
    expect(inside).toContain("c: 10 B (50.0% of other, 10.0% of the total)");
    expect(inside).toContain("←/esc back");

    const backWithArrow = await pressAndRead("\u001B[D");

    expect(backWithArrow).not.toContain("all packages ›");
    expect(backWithArrow).toContain("> .. other (3 packages)"); // the selection is remembered

    await pressAndRead("\r");
    // A lone escape is only recognized after readline's ~500 ms wait for a longer key sequence.
    const backWithEscape = await pressAndRead("\u001B", 700);

    expect(backWithEscape).toContain("> .. other (3 packages)");
    expect(backWithEscape).not.toContain("all packages ›");
    expect(backWithEscape).not.toContain("of all"); // no leftovers from the opened level

    input.press("q");
    await done;
  });

  it("opens a package slice into its parts and keeps its color", async () => {
    const input = new FakeInput();
    const output = new FakeOutput();
    const done = runInteractive({
      slices: [
        {
          label: "app",
          size: 30,
          children: [
            { label: "app (own files)", size: 20 },
            { label: "dep", size: 10 },
          ],
          title: "app: own files",
        },
        { label: "leaf", size: 10 },
      ],
      maxSlices: 8,
      radius: 3,
      color: false,
      header: "2 direct dependencies",
      input,
      output,
      frameMs: 1,
    });

    await sleep(30);
    const top = output.screen();

    expect(top).toContain("> ## app");
    expect(top).toContain("enter open");

    input.press("\r");
    await sleep(30);
    const inside = output.screen();

    expect(inside).toContain("all packages › app · 30 B");
    // The heading sits right above the list, lined up with the swatches.
    expect(inside).toMatch(/ {5}app: own files\n.* {3}> ## app \(own files\)/);
    expect(inside).toContain("@@ dep              10 B");
    expect(inside).toContain("(66.7% of app, 50.0% of the total)");

    input.press("\u001B[D");
    input.press("\u001B[B"); // down to "leaf", which has no parts
    await sleep(30);
    const atLeaf = output.screen();

    expect(atLeaf).toContain("> @@ leaf");
    expect(atLeaf).not.toContain("enter open");

    input.press("\r"); // does nothing
    input.press("x"); // nor does a key deps-piechart doesn't use
    await sleep(30);
    expect(output.screen()).not.toContain("all packages ›");

    input.press("q");
    await done;
  });

  it("ends up on the right frame after many fast key presses", async () => {
    const input = new FakeInput();
    const output = new FakeOutput();
    const many = Array.from({ length: 6 }, (_, index) => ({
      label: `pkg${index}`,
      size: 60 - index * 10,
    }));
    const done = runInteractive({
      slices: many,
      maxSlices: 8,
      radius: 3,
      color: false,
      header: "6 packages",
      input,
      output,
      frameMs: 1,
    });

    // A held-down arrow key: several repeats arrive in one chunk.
    input.press("\u001B[B".repeat(4) + "\u001B[A");
    await sleep(150);

    const screen = output.screen();

    expect(screen).toContain("> ** pkg3"); // down 4 times, then up once
    expect(screen.match(/ {3}> /g)).toHaveLength(1); // the selection marker, after the pie
    expect(screen.split("\n")[0]).toBe("6 packages");

    input.press("q");
    await done;
  });

  it("shrinks the radius to fit a short window", async () => {
    const input = new FakeInput();
    const output = new FakeOutput();

    output.rows = 20;

    const done = runInteractive({
      slices,
      maxSlices: 8,
      radius: 20,
      color: false,
      header: "",
      input,
      output,
      frameMs: 1,
    });

    await sleep(50);
    const screen = output.screen();

    // The whole frame fits in the window, key hint included.
    expect(screen.split("\n").length).toBeLessThanOrEqual(20);
    expect(screen).toContain("q quit");

    input.press("q");
    await done;
  });

  it("ignores enter on a slice that is not 'other'", async () => {
    const input = new FakeInput();
    const output = new FakeOutput();
    const done = runInteractive({
      slices,
      maxSlices: 8,
      radius: 3,
      color: false,
      header: "",
      input,
      output,
      frameMs: 1,
    });

    await sleep(150);
    const before = output.written;

    input.press("\r");
    await sleep(50);
    expect(output.written).toBe(before);

    input.press("q");
    await done;
  });

  it("handles colors, an unknown window size, Home, an untitled slice and Ctrl+C", async () => {
    const input = new FakeInput();
    const output = new FakeOutput();

    Object.assign(output, { columns: undefined, rows: undefined });

    const done = runInteractive({
      slices: [
        { label: "big", size: 30 },
        { label: "parts", size: 20, children: [{ label: "x", size: 20 }] },
      ],
      maxSlices: 8,
      radius: 3,
      color: true,
      header: "2 packages",
      input,
      output,
      frameMs: 1,
    });

    await sleep(30);
    expect(output.written).toContain("\u001B[2m↑/↓ select"); // the key hint is dimmed

    input.press("\u001B[B"); // down to "parts"
    input.press("\r"); // open it: with no title of its own, its label is the heading
    await sleep(30);
    expect(output.written).toContain("\u001B[1mparts\u001B[22m");

    input.press("\u001B[D"); // back to the top, where "parts" is still selected
    input.press("\u001B[H"); // Home goes back to the first row
    await sleep(30);
    expect(output.screen()).toContain("big: 30 B");

    input.press("\u0003"); // Ctrl+C quits
    await done;
  });

  it("draws nothing more once it has quit, even with a redraw pending", async () => {
    const input = new FakeInput();
    const output = new FakeOutput();
    const done = runInteractive({
      slices,
      maxSlices: 8,
      radius: 3,
      color: false,
      header: "2 packages",
      input,
      output,
      frameMs: 1,
    });

    await sleep(30);
    // Down asks for a redraw on the next turn of the event loop; q quits before it comes.
    input.press("\u001B[Bq");
    await done;

    const afterQuit = output.written;

    await sleep(30);
    expect(output.written).toBe(afterQuit);
  });
});
