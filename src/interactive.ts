import { emitKeypressEvents } from "node:readline";

import { formatBytes, formatPercent } from "./format";
import { type Slice, canOpen, fitWidth, groupSlices, renderChart } from "./pie";

/** Default for how far (in rows) the selected slice reaches past the pie's edge. */
export const DEFAULT_GROW = 1;
/** The smallest and largest values allowed for --grow. */
export const MIN_GROW = 1;
export const MAX_GROW = 3;
const GROW_STEP = 0.5;
const FRAME_MS = 30;

const ESC = "\u001B[";
const HIDE_CURSOR = `${ESC}?25l`;
const SHOW_CURSOR = `${ESC}?25h`;
const CLEAR_TO_END_OF_LINE = `${ESC}K`;
const CLEAR_BELOW = `${ESC}J`;
const CLEAR_SCREEN = `${ESC}2J`;
// The alternate screen is a separate page without scrollback, as used by less and htop. Drawing
// there at fixed rows means a resize, which makes the terminal rewrap the text on the normal
// screen, can never leave pieces of old frames behind.
const ENTER_ALT_SCREEN = `${ESC}?1049h`;
const LEAVE_ALT_SCREEN = `${ESC}?1049l`;
// Synchronized output: the terminal holds the frame back until it is complete, then shows it all
// at once. Terminals that do not support it ignore these codes.
const BEGIN_FRAME = `${ESC}?2026h`;
const END_FRAME = `${ESC}?2026l`;
const MIN_RADIUS = 3;
/** Lines around the chart: header, breadcrumb, blank, blank, detail line, key hint. */
const LINES_AROUND_CHART = 6;

interface Key {
  name?: string;
  ctrl?: boolean;
}

/** The parts of a terminal input stream this module uses; `process.stdin` fits it. */
export interface KeyInput extends NodeJS.EventEmitter {
  isTTY?: boolean;
  setRawMode?: (mode: boolean) => unknown;
  resume: () => unknown;
  pause: () => unknown;
}

/** The parts of a terminal output stream this module uses; `process.stdout` fits it. */
export interface ScreenOutput extends NodeJS.EventEmitter {
  columns?: number;
  rows?: number;
  write: (text: string) => unknown;
}

export interface InteractiveOptions {
  /** The top-level slices, already grouped with `groupSlices`. */
  slices: ReadonlyArray<Slice>;
  /** How many slices to show when a slice is opened. */
  maxSlices: number;
  radius: number;
  /** Radius (in rows) of the donut hole; 0 draws a solid pie. Default 0. */
  hole?: number;
  /** How far (in rows) the selected slice grows outward. Default `DEFAULT_GROW`. */
  grow?: number;
  color: boolean;
  /** The first line above the chart, such as the package count and folder. */
  header: string;
  input: KeyInput;
  output: ScreenOutput;
  /** Milliseconds between animation frames. */
  frameMs?: number;
}

/** One pie on the drill-down stack: the top level, or an opened slice. */
interface Level {
  slices: ReadonlyArray<Slice>;
  selected: number;
  growth: Array<number>;
  /** The label of the slice this level was opened from; undefined at the top. */
  label?: string;
  /** The heading above the legend; undefined at the top. */
  title?: string;
}

/**
 * Decides whether to start interactive mode. It is on by default, but only makes sense when a
 * person is at a terminal: it turns off with --no-interactive / --static, --json, in CI, and when
 * input or output is not a terminal (piped or redirected).
 */
export const shouldRunInteractive = (
  flags: { interactive?: boolean; static?: boolean; json?: boolean },
  env: Readonly<Record<string, string | undefined>>,
  inputIsTTY: boolean,
  outputIsTTY: boolean,
): boolean => {
  if (flags.interactive === false || flags.static === true || flags.json === true) {
    return false;
  }

  const ci = env["CI"];

  if (ci !== undefined && ci !== "" && ci !== "0" && ci !== "false") {
    return false;
  }

  return inputIsTTY && outputIsTTY;
};

/**
 * Moves each slice's growth one step toward its target: `fullGrowth` for the selected slice,
 * 0 for the rest. Returns whether anything changed.
 */
export const stepGrowth = (
  growth: Array<number>,
  selected: number,
  fullGrowth: number,
): boolean => {
  let changed = false;

  growth.forEach((current, index) => {
    const target = index === selected ? fullGrowth : 0;

    if (current !== target) {
      growth[index] =
        current < target
          ? Math.min(target, current + GROW_STEP)
          : Math.max(target, current - GROW_STEP);
      changed = true;
    }
  });

  return changed;
};

/**
 * The line under the chart that describes the selected slice.
 * @param slices - The slices of the pie being shown.
 * @param selected - Index of the selected slice.
 * @param grandTotal - Size of everything scanned. When the pie shows only part of it (an opened
 * slice), the line gives both the share of that part and the share of everything.
 * @param partLabel - The label of the opened slice, used to name the part. Any count in
 * parentheses, such as in "other (12 packages)", is left out.
 */
export const describeSlice = (
  slices: ReadonlyArray<Slice>,
  selected: number,
  grandTotal?: number,
  partLabel = "other",
): string => {
  const slice = slices[selected];

  if (slice === undefined) {
    return "";
  }

  const total = slices.reduce((sum, item) => sum + item.size, 0);
  const shares =
    grandTotal === undefined || grandTotal === total
      ? `${formatPercent(slice.size / total)} of the total`
      : `${formatPercent(slice.size / total)} of ${partLabel.replace(/ \(.*\)$/, "")}, ${formatPercent(slice.size / grandTotal)} of the total`;
  const note = slice.note === undefined ? "" : ` · ${slice.note}`;

  return `${slice.label}: ${formatBytes(slice.size)} (${shares})${note}`;
};

/** The key hint at the bottom, listing only the keys that do something right now. */
export const keyHint = (canOpen: boolean, canGoBack: boolean): string =>
  [
    "↑/↓ select",
    ...(canOpen ? ["enter open"] : []),
    ...(canGoBack ? ["←/esc back"] : []),
    "q quit",
  ].join(" · ");

/** The code that moves the cursor to the start of a screen row, counted from 0. */
const moveToRow = (row: number): string => `${ESC}${row + 1};1H`;

/**
 * Builds the terminal output that turns the previous frame into the next one. Each line is drawn
 * at its own row from the top of the screen. Only lines that changed are rewritten, and each is
 * written over the old text before the rest of the line is cleared, so no line is ever blank on
 * screen. That avoids flicker.
 * @param previous - The lines currently on screen, from the top row down.
 * @param next - The lines to show. Each must fit the terminal's width, or it would wrap.
 * @returns The text to write.
 */
export const frameUpdate = (
  previous: ReadonlyArray<string>,
  next: ReadonlyArray<string>,
): string => {
  const body = next
    .map((line, row) =>
      line === previous[row] ? "" : `${moveToRow(row)}${line}${CLEAR_TO_END_OF_LINE}`,
    )
    .join("");
  const clearRest = next.length < previous.length ? `${moveToRow(next.length)}${CLEAR_BELOW}` : "";

  return `${BEGIN_FRAME}${body}${clearRest}${END_FRAME}`;
};

/**
 * The largest radius, up to `requested`, at which the whole frame fits in the terminal: every
 * line in its height, and the pie, with room to grow, in its width. Anything that does not fit
 * would be cut off at the window's edge.
 * @param requested - The radius asked for with --radius.
 * @param size - The terminal's size.
 * @param size.rows - Its height in rows, or undefined when it is unknown.
 * @param size.columns - Its width in columns, or undefined when it is unknown.
 * @param chartHeight - How many lines the chart takes at a given radius.
 * @param margin - How many rows the selected slice grows past the radius.
 */
export const fitRadius = (
  requested: number,
  size: { rows?: number; columns?: number },
  chartHeight: (radius: number) => number,
  margin = 0,
): number => {
  const { rows, columns } = size;
  // The pie is 4 columns wide for each row of radius, the same as `renderChart` reserves.
  const fits = (radius: number): boolean =>
    (rows === undefined || chartHeight(radius) + LINES_AROUND_CHART <= rows) &&
    (columns === undefined || (radius + margin) * 4 <= columns);
  let radius = requested;

  while (radius > MIN_RADIUS && !fits(radius)) {
    radius--;
  }

  return radius;
};

/** A new drill-down level showing the given slices, with nothing grown yet. */
const newLevel = (slices: ReadonlyArray<Slice>, opened?: Slice): Level => ({
  slices,
  selected: 0,
  growth: slices.map(() => 0),
  label: opened?.label,
  title: opened === undefined ? undefined : (opened.title ?? opened.label),
});

/**
 * Shows the chart and lets the user move through the legend with the arrow keys.
 * The selected slice grows outward in a short animation. Enter on a slice that has parts, such as
 * "other", opens it as a pie of its own; left arrow, Backspace or Esc go back. Resolves when the user quits.
 */
export const runInteractive = (options: InteractiveOptions): Promise<void> => {
  const { maxSlices, radius, color, header, input, output } = options;
  const { hole = 0, grow = DEFAULT_GROW, frameMs = FRAME_MS } = options;
  const grandTotal = options.slices.reduce((sum, slice) => sum + slice.size, 0);
  const stack: Array<Level> = [newLevel(options.slices)];
  let onScreen: ReadonlyArray<string> = [];
  let drawPending = false;
  let closed = false;
  let timer: ReturnType<typeof setInterval> | undefined;

  /** The level being shown: the last one on the stack. */
  // The stack always holds the top level, so the fallback, for the type checker, never runs.
  /* v8 ignore next */
  const current = (): Level => stack.at(-1) ?? newLevel(options.slices);

  /** Draws the current level, rewriting only the lines that changed since the last frame. */
  const draw = (): void => {
    drawPending = false;

    // A redraw requested just before quitting must not paint over the restored terminal.
    if (closed) {
      return;
    }

    const level = current();
    const nested = stack.length > 1;
    const levelTotal = level.slices.reduce((sum, slice) => sum + slice.size, 0);
    const chartOptions = {
      color,
      margin: grow,
      grow: level.growth,
      selected: level.selected,
      grandTotal: nested ? grandTotal : undefined,
      title: level.title,
      width: output.columns ?? 80,
    };
    // When the pie is shrunk to fit, the hole shrinks with it so the donut keeps its shape.
    const holeAt = (pieRadius: number): number => Math.round((hole * pieRadius) / radius);
    const shownRadius = fitRadius(
      radius,
      output,
      (candidate) =>
        renderChart(level.slices, { ...chartOptions, radius: candidate, hole: holeAt(candidate) })
          .length,
      grow,
    );
    const chart = renderChart(level.slices, {
      ...chartOptions,
      radius: shownRadius,
      hole: holeAt(shownRadius),
    });
    const breadcrumb = nested
      ? ["all packages", ...stack.slice(1).map((item) => item.label)].join(" › ") +
        ` · ${formatBytes(levelTotal)}`
      : "";
    const selectedSlice = level.slices[level.selected];
    const hint = keyHint(selectedSlice !== undefined && canOpen(selectedSlice), nested);
    const frame = [
      header,
      breadcrumb,
      "",
      ...chart,
      "",
      describeSlice(level.slices, level.selected, nested ? grandTotal : undefined, level.label),
      color ? `${ESC}2m${hint}${ESC}22m` : hint,
    ];
    // Lines are cut to the window, since a wrapped line would push the rows below it down. The
    // frame also stops at the bottom row, for windows too small even for the smallest pie.
    const lines = frame
      .slice(0, output.rows ?? frame.length)
      .map((line) => fitWidth(line, output.columns ?? 80));

    output.write(frameUpdate(onScreen, lines));
    onScreen = lines;
  };

  /**
   * Asks for a redraw. Requests made in quick succession, such as a held-down arrow key whose
   * repeats arrive together, are combined into one frame.
   */
  const requestDraw = (): void => {
    if (!drawPending) {
      drawPending = true;
      setImmediate(draw);
    }
  };

  /** Redraws everything after a resize, since the terminal may have rewrapped the old frame. */
  const redrawAll = (): void => {
    output.write(CLEAR_SCREEN);
    onScreen = [];
    requestDraw();
  };

  /** Starts the growth animation, unless it is already running. */
  const animate = (): void => {
    if (timer !== undefined) {
      return;
    }

    timer = setInterval(() => {
      const level = current();

      if (stepGrowth(level.growth, level.selected, grow)) {
        requestDraw();
      } else {
        clearInterval(timer);
        timer = undefined;
      }
    }, frameMs);
  };

  /** Selects a row, clamped to the first and last rows. */
  const select = (index: number): void => {
    const level = current();
    const next = Math.min(level.slices.length - 1, Math.max(0, index));

    if (next !== level.selected) {
      level.selected = next;
      requestDraw();
      animate();
    }
  };

  /** Opens the selected slice as a pie of its own, if it has parts. */
  const open = (): void => {
    const slice = current().slices[current().selected];

    if (slice?.children === undefined || !canOpen(slice)) {
      return;
    }

    // Grouped for the radius asked for. If the pie is shrunk to fit the terminal, slices that
    // become too small to draw are drawn a little wider instead (see `renderPie`).
    stack.push(newLevel(groupSlices(slice.children, maxSlices, { radius, color }), slice));
    requestDraw();
    animate();
  };

  /** Goes back to the previous level. Returns false at the top level, where there is none. */
  const back = (): boolean => {
    if (stack.length <= 1) {
      return false;
    }

    stack.pop();
    requestDraw();
    animate();

    return true;
  };

  return new Promise((resolve) => {
    /** Stops listening for keys and gives the terminal back in its normal state. */
    const cleanup = (): void => {
      closed = true;

      if (timer !== undefined) {
        clearInterval(timer);
      }

      input.off("keypress", onKeypress);
      output.off("resize", redrawAll);
      process.off("exit", restoreTerminal);
      input.setRawMode?.(false);
      input.pause();
      restoreTerminal();
      // The alternate screen is gone now, so leave the last chart on the normal screen to read.
      // The key hint is left out, since the keys no longer do anything.
      output.write(`${onScreen.slice(0, -1).join("\n")}\n`);
      resolve();
    };

    /** Leaves the alternate screen and shows the cursor again. */
    const restoreTerminal = (): void => {
      output.write(`${LEAVE_ALT_SCREEN}${SHOW_CURSOR}`);
    };

    /** Handles one key press. */
    const onKeypress = (_text: string | undefined, key: Key | undefined): void => {
      const name = key?.name;

      if (name === "q" || (key?.ctrl === true && name === "c")) {
        cleanup();
      } else if (name === "escape") {
        if (!back()) {
          cleanup();
        }
      } else if (name === "left" || name === "backspace") {
        back();
      } else if (name === "return" || name === "enter" || name === "right") {
        open();
      } else if (name === "up" || name === "k") {
        select(current().selected - 1);
      } else if (name === "down" || name === "j") {
        select(current().selected + 1);
      } else if (name === "home") {
        select(0);
      } else if (name === "end") {
        select(current().slices.length - 1);
      }
    };

    emitKeypressEvents(input as NodeJS.ReadableStream);
    input.setRawMode?.(true);
    input.on("keypress", onKeypress);
    input.resume();
    output.on("resize", redrawAll);
    // If the process ends some other way, still give the terminal back as it was.
    process.on("exit", restoreTerminal);
    output.write(`${ENTER_ALT_SCREEN}${CLEAR_SCREEN}${HIDE_CURSOR}`);
    draw();
    animate();
  });
};
