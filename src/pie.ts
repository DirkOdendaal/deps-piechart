import { countOf, formatBytes, formatPercent } from "./format";

export interface Slice {
  label: string;
  size: number;
  /**
   * What the slice is made of, so it can be opened as a pie of its own: the items an "other" slice
   * groups, or a package's own files and its dependencies.
   */
  children?: ReadonlyArray<Slice>;
  /** Marks the "other" slice made by `groupSlices`, which is drawn in grey. */
  other?: boolean;
  /** Extra detail shown when the slice is selected, such as which packages use it. */
  note?: string;
  /** The heading above the legend once the slice is opened. Default: its label. */
  title?: string;
}

export interface ChartOptions {
  /** Radius of the pie in terminal rows. The pie is 2 × radius rows tall and 4 × radius columns wide. */
  radius: number;
  /** Use ANSI colors. Without colors, each slice is drawn with its own character instead. */
  color: boolean;
  /**
   * Empty space (in rows) reserved around the pie, so slices can grow outward without the chart
   * changing size. Default 0.
   */
  margin?: number;
  /** How far (in rows) each slice's outer edge reaches past the radius, by slice index. Default 0. */
  grow?: ReadonlyArray<number>;
  /** Radius (in rows) of the empty hole in the middle, which makes the pie a donut. Default 0. */
  hole?: number;
  /** Index of the legend row to highlight. Default: none, and no selection column is drawn. */
  selected?: number;
  /**
   * Size of everything scanned, when the chart shows only part of it (inside "other").
   * Adds a "% of all" column to the legend.
   */
  grandTotal?: number;
  /** A heading shown above the legend, such as the name of the opened slice. */
  title?: string;
}

/** The most slices a chart can show; each one needs its own color and fill character. */
export const MAX_SLICES = 12;

/**
 * Twelve clearly different hues from the 256-color palette, which nearly every terminal supports
 * (terminals with fewer colors show the closest one). The basic 16 colors only offer six hues,
 * and their "bright" versions look the same as the normal ones in many themes.
 * Values are palette numbers, used as "38;5;n" for the text color and "48;5;n" for the background.
 */
const COLORS = [
  39, // blue
  208, // orange
  141, // purple
  77, // green
  204, // pink
  220, // yellow
  44, // teal
  160, // red
  111, // light blue
  150, // olive
  177, // violet
  180, // tan
] as const;
const FILLS = ["#", "@", "%", "*", "+", "=", "o", "x", "~", "&", "$", ":"] as const;
const OTHER_COLOR = 243; // grey
const OTHER_FILL = ".";
const SOLID = "█";
// Half blocks: with colors on, each terminal cell shows two pixels, one above the other.
// "▀" paints the top half in the text color and the bottom half in the background color.
const UPPER_HALF = "▀";
const LOWER_HALF = "▄";
const RESET_COLORS = "\u001B[39;49m";

interface SliceStyle {
  color: number;
  fill: string;
}

/** Whether a slice can be opened as a pie of its own. */
export const canOpen = (slice: Slice): boolean => (slice.children?.length ?? 0) > 0;

/** The color and fill character for a slice. The "other" slice is always grey dots. */
const styleOf = (slices: ReadonlyArray<Slice>, index: number): SliceStyle => {
  if (slices[index]?.other === true) {
    return { color: OTHER_COLOR, fill: OTHER_FILL };
  }

  // The index is always in range, so the fallbacks, which only satisfy the type checker, never run.
  return {
    color: /* v8 ignore next */ COLORS[index % COLORS.length] ?? 7,
    fill: /* v8 ignore next */ FILLS[index % FILLS.length] ?? "#",
  };
};

/** Wraps text in an ANSI foreground color. */
const paint = (text: string, color: number): string => `\u001B[38;5;${color}m${text}\u001B[39m`;

/** The two-character color sample shown before each legend row. */
const swatch = (style: SliceStyle, color: boolean): string =>
  color ? paint(SOLID.repeat(2), style.color) : style.fill.repeat(2);

// eslint-disable-next-line no-control-regex -- matching ANSI escape codes is the point
const ANSI_PATTERN = /\u001B\[[0-9;]*m/g;

/** The width of a string as shown in a terminal, ignoring ANSI color codes. */
export const visibleWidth = (text: string): number => text.replace(ANSI_PATTERN, "").length;

/**
 * Cuts a line to fit a terminal width, ending it with "…" when anything was cut. Color codes are
 * kept and do not count toward the width; all styles are reset after a cut.
 * @param text - The line, which may contain ANSI color codes.
 * @param width - The number of columns available.
 */
export const fitWidth = (text: string, width: number): string => {
  if (visibleWidth(text) <= width) {
    return text;
  }

  // eslint-disable-next-line no-control-regex -- splitting on ANSI escape codes is the point
  const tokens = Array.from(text.matchAll(/\u001B\[[0-9;]*m|[^\u001B]/g), (match) => match[0]);
  let result = "";
  let shown = 0;
  let colored = false;

  for (const token of tokens) {
    if (token.startsWith("\u001B")) {
      result += token;
      colored = true;
    } else if (shown < width - 1) {
      result += token;
      shown++;
    } else {
      break;
    }
  }

  // A full reset, since a cut can also fall inside bold or inverse text.
  return `${result}${width > 0 ? "…" : ""}${colored ? "\u001B[0m" : ""}`;
};

/** How many pixels a slice needs along the pie's edge to be sure to show up on it. */
const MIN_EDGE_PIXELS = 2;

/**
 * The smallest share of the pie that is sure to be drawn: `MIN_EDGE_PIXELS` along the edge.
 * Pixels are sampled at their centers, so a thinner slice can fall between them and vanish.
 * With colors a pixel is half a cell, half a unit each way, so the edge is 4π × radius pixels
 * long. Without colors a pixel is a whole cell, a full unit tall, so where the edge runs up and
 * down (at 3 and 9 o'clock) it is only 2π × radius pixels long.
 */
export const minVisibleShare = (radius: number, color: boolean): number =>
  MIN_EDGE_PIXELS / ((color ? 4 : 2) * Math.PI * radius);

/**
 * Keeps the largest slices and groups the rest into one "other" slice,
 * so the chart never has more than `maxSlices` slices. The "other" slice keeps the items it
 * groups in `children`, largest first.
 *
 * Given the chart's size, slices too small to be drawn (see `minVisibleShare`) go into "other"
 * too. A single such slice is kept as it is, rather than becoming an "other" of one; `renderPie`
 * draws it a little wider so it still shows. The largest slice is always kept.
 */
export const groupSlices = (
  items: ReadonlyArray<Slice>,
  maxSlices: number,
  chart?: Pick<ChartOptions, "radius" | "color">,
): Array<Slice> => {
  if (maxSlices < 2) {
    throw new RangeError(`maxSlices must be at least 2, got ${maxSlices}`);
  }

  const sorted = [...items].sort((a, b) => b.size - a.size);
  const fits = sorted.length <= maxSlices;
  const kept = fits ? sorted : sorted.slice(0, maxSlices - 1);
  const total = sorted.reduce((sum, slice) => sum + slice.size, 0);
  const minSize = chart === undefined ? 0 : minVisibleShare(chart.radius, chart.color) * total;
  // Kept slices are largest first, so the ones too small to draw are at the end.
  const firstTooSmall = kept.findIndex((slice, index) => index > 0 && slice.size < minSize);
  const tooSmall = firstTooSmall === -1 ? 0 : kept.length - firstTooSmall;

  if (fits && tooSmall < 2) {
    return sorted;
  }

  const rest = sorted.slice(kept.length - tooSmall);
  const restSize = rest.reduce((sum, slice) => sum + slice.size, 0);

  kept.length -= tooSmall;

  return [
    ...kept,
    {
      label: `other (${countOf(rest.length, "package")})`,
      size: restSize,
      children: rest,
      other: true,
      title: "other: the smaller slices",
    },
  ];
};

/**
 * Draws the pie as lines of text. Slices start at 12 o'clock and run clockwise, largest first.
 * Terminal cells are about twice as tall as they are wide, so each row covers two columns per unit.
 * A slice with a `grow` value keeps its angle but reaches further out, like a slice pulled out.
 *
 * With colors, every cell is split into a top and a bottom pixel using half-block characters,
 * which doubles the vertical resolution. Without colors, each cell is one pixel drawn with the
 * slice's own character, since a character cannot show two slices at once.
 */
export const renderPie = (slices: ReadonlyArray<Slice>, options: ChartOptions): Array<string> => {
  const total = slices.reduce((sum, slice) => sum + slice.size, 0);

  if (total <= 0) {
    return [];
  }

  const { radius, color, margin = 0, grow = [], hole = 0 } = options;
  const canvas = radius + margin;
  const outerLimit = radius + Math.max(0, ...grow);
  const ends: Array<number> = [];
  let running = 0;

  for (const share of drawnShares(slices, minVisibleShare(radius, color))) {
    running += share;
    ends.push(running);
  }

  // Rounding can leave the last end a hair under 1; it must reach all the way round.
  ends[ends.length - 1] = 1;

  const sliceAt = (x: number, y: number): number => {
    // atan2(x, y) is 0 at 12 o'clock and grows clockwise.
    let angle = Math.atan2(x, y);

    if (angle < 0) {
      angle += 2 * Math.PI;
    }

    const fraction = angle / (2 * Math.PI);
    const index = ends.findIndex((end) => fraction < end);

    // The last end is exactly 1 and the fraction is always below it, so a slice is always found.
    return index === -1 ? /* v8 ignore next */ slices.length - 1 : index;
  };

  const rows: Array<string> = [];

  const cellSlice = (x: number, y: number): number => {
    const distanceSquared = x * x + y * y;

    if (distanceSquared > outerLimit * outerLimit || distanceSquared < hole * hole) {
      return -1;
    }

    const slice = sliceAt(x, y);
    const reach = radius + (grow[slice] ?? 0);

    return distanceSquared <= reach * reach ? slice : -1;
  };

  for (let row = 0; row < canvas * 2; row++) {
    const cells: Array<Cell> = [];

    for (let col = 0; col < canvas * 4; col++) {
      const x = (col + 0.5) / 2 - canvas;

      if (color) {
        // The centers of the cell's top and bottom halves.
        const top = cellSlice(x, canvas - (row + 0.25));
        const bottom = cellSlice(x, canvas - (row + 0.75));

        cells.push(halfBlockCell(slices, top, bottom));
      } else {
        const slice = cellSlice(x, canvas - (row + 0.5));

        cells.push({ text: slice === -1 ? " " : styleOf(slices, slice).fill });
      }
    }

    rows.push(joinCells(cells));
  }

  return rows;
};

/**
 * The share of the pie each slice is drawn with: its real share, except that a slice smaller
 * than `minShare` is drawn at `minShare` so it still shows. The space comes from the other
 * slices, which all shrink by the same factor, so they stay in proportion to each other.
 * When there is no room for every slice to get `minShare`, or every slice is empty, every slice
 * is drawn the same size.
 */
export const drawnShares = (slices: ReadonlyArray<Slice>, minShare: number): Array<number> => {
  const sizes = slices.map((slice) => slice.size);

  if (!sizes.some((size) => size > 0)) {
    return sizes.map(() => 1 / sizes.length);
  }

  const floor = Math.min(minShare, 1 / sizes.length);
  const raised = new Set<number>();
  let scale: number;

  // Raising a slice shrinks the rest, which can push another one under the floor; repeat until
  // none does. The largest slice is never raised while `floor` is at most 1 / count, so this
  // ends, and what is left to share out (`rest`) never drops to 0.
  for (;;) {
    const rest = sizes.reduce((sum, size, index) => (raised.has(index) ? sum : sum + size), 0);

    scale = (1 - raised.size * floor) / rest;

    const under = sizes.flatMap((size, index) =>
      !raised.has(index) && size * scale < floor ? [index] : [],
    );

    if (under.length === 0) {
      break;
    }

    under.forEach((index) => raised.add(index));
  }

  return sizes.map((size, index) => (raised.has(index) ? floor : size * scale));
};

/** One terminal cell: a character, with optional text and background palette colors. */
interface Cell {
  text: string;
  fg?: number;
  bg?: number;
}

/**
 * The cell that shows slice `top` in its upper half and slice `bottom` in its lower half
 * (-1 means empty).
 */
const halfBlockCell = (slices: ReadonlyArray<Slice>, top: number, bottom: number): Cell => {
  const colorOf = (slice: number): number => styleOf(slices, slice).color;

  if (top === -1 && bottom === -1) {
    return { text: " " };
  }

  if (top === bottom) {
    return { text: SOLID, fg: colorOf(top) };
  }

  if (bottom === -1) {
    return { text: UPPER_HALF, fg: colorOf(top) };
  }

  if (top === -1) {
    return { text: LOWER_HALF, fg: colorOf(bottom) };
  }

  return { text: UPPER_HALF, fg: colorOf(top), bg: colorOf(bottom) };
};

/**
 * Joins cells into one line, writing color codes only where the colors change,
 * so a line stays short and the terminal has less to redraw.
 */
const joinCells = (cells: ReadonlyArray<Cell>): string => {
  let line = "";
  let fg: number | undefined;
  let bg: number | undefined;

  for (const cell of cells) {
    if (cell.fg !== fg || cell.bg !== bg) {
      if (fg !== undefined || bg !== undefined) {
        line += RESET_COLORS;
      }

      if (cell.fg !== undefined) {
        line += `\u001B[38;5;${cell.fg}m`;
      }

      if (cell.bg !== undefined) {
        line += `\u001B[48;5;${cell.bg}m`;
      }

      fg = cell.fg;
      bg = cell.bg;
    }

    line += cell.text;
  }

  return fg !== undefined || bg !== undefined ? line + RESET_COLORS : line;
};

/**
 * Draws the legend: a swatch, the name, the size and the share of the chart for each slice.
 * With a `grandTotal`, a second column shows each slice's share of everything scanned.
 * With a `selected` row, every row gets a selection column and the selected row is marked
 * (and shown in inverse video when colors are on).
 */
export const renderLegend = (
  slices: ReadonlyArray<Slice>,
  options: Pick<ChartOptions, "color" | "selected" | "grandTotal">,
): Array<string> => {
  const { color, selected, grandTotal } = options;
  const total = slices.reduce((sum, slice) => sum + slice.size, 0);
  const share = (size: number, of: number): string => formatPercent(of > 0 ? size / of : 0);
  const rows = slices.map((slice) => [
    slice.label,
    formatBytes(slice.size),
    share(slice.size, total),
    ...(grandTotal === undefined ? [] : [`${share(slice.size, grandTotal)} of all`]),
  ]);
  // The widest cell in each column; the first row starts from nothing.
  const widths = rows.reduce<Array<number>>(
    (widest, cells) => cells.map((cell, column) => Math.max(cell.length, widest[column] ?? 0)),
    [],
  );

  return rows.map((cells, index) => {
    // The name is left-aligned; sizes and percentages are right-aligned so their digits line up.
    // Every row has a width for each of its columns, so the fallback never runs.
    const text = cells
      .map((cell, column) => {
        /* v8 ignore next */
        const width = widths[column] ?? 0;

        return column === 0 ? cell.padEnd(width) : cell.padStart(width);
      })
      .join("  ");
    const row = `${swatch(styleOf(slices, index), color)} `;

    if (selected === undefined) {
      return row + text;
    }

    if (index !== selected) {
      return `  ${row}${text}`;
    }

    return `> ${row}${color ? `\u001B[7m${text}\u001B[27m` : text}`;
  });
};

/**
 * Puts the pie and the legend together, pie first: the pie on the left and the legend on the
 * right when the terminal is wide enough, otherwise the pie above the legend. With the pie first,
 * it stays in the same place however long the names in the legend are.
 */
export const renderChart = (
  slices: ReadonlyArray<Slice>,
  options: ChartOptions & { width: number },
): Array<string> => {
  const pie = renderPie(slices, options);
  const rows = renderLegend(slices, options);
  // The heading lines up with the swatches, past the selection column when there is one.
  const indent = options.selected === undefined ? "" : "  ";
  const title = options.color ? `\u001B[1m${options.title}\u001B[22m` : options.title;
  const legend = options.title === undefined ? rows : [`${indent}${title}`, ...rows];
  const gap = "   ";
  const pieWidth = (options.radius + (options.margin ?? 0)) * 4;
  const legendWidth = Math.max(0, ...legend.map(visibleWidth));

  if (pieWidth + gap.length + legendWidth > options.width) {
    return [...pie.map((line) => line.trimEnd()), "", ...legend];
  }

  const height = Math.max(pie.length, legend.length);
  const legendTop = Math.max(0, Math.floor((pie.length - legend.length) / 2));
  const lines: Array<string> = [];

  for (let row = 0; row < height; row++) {
    const pieLine = pie[row] ?? "";
    const paddedPie = pieLine + " ".repeat(Math.max(0, pieWidth - visibleWidth(pieLine)));

    lines.push(`${paddedPie}${gap}${legend[row - legendTop] ?? ""}`.trimEnd());
  }

  return lines;
};
