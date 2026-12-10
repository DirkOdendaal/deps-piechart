const UNITS = ["B", "kB", "MB", "GB", "TB"] as const;

/**
 * Formats a byte count with decimal units (1 kB = 1000 B), the same convention npm uses.
 * Values of 100 or more in a unit get no decimals; smaller values get one.
 */
export const formatBytes = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes < 0) {
    throw new RangeError(`Invalid byte count: ${bytes}`);
  }

  let value = bytes;
  let unit = 0;

  // 999.5 rather than 1000: anything above it would round up to "1000" in the current unit.
  while (value >= 999.5 && unit < UNITS.length - 1) {
    value /= 1000;
    unit++;
  }

  const digits = unit === 0 || value >= 100 ? 0 : 1;

  return `${value.toFixed(digits)} ${UNITS[unit]}`;
};

/** Formats a fraction (0 to 1) as a percentage with one decimal. */
export const formatPercent = (fraction: number): string => {
  if (fraction > 0 && fraction < 0.0005) {
    return "<0.1%";
  }

  return `${(fraction * 100).toFixed(1)}%`;
};

/**
 * Decides whether to print ANSI colors.
 * An explicit --color / --no-color flag wins, then FORCE_COLOR, then NO_COLOR (https://no-color.org),
 * and otherwise colors are used only when printing to a terminal.
 */
export const shouldUseColor = (
  flag: boolean | undefined,
  env: Readonly<Record<string, string | undefined>>,
  isTTY: boolean,
): boolean => {
  if (flag !== undefined) {
    return flag;
  }

  const force = env["FORCE_COLOR"];

  if (force !== undefined) {
    return force !== "0" && force !== "false";
  }

  const noColor = env["NO_COLOR"];

  if (noColor !== undefined && noColor !== "") {
    return false;
  }

  return isTTY;
};

/**
 * A count with its noun, in the singular for exactly one: "1 package", "3 packages".
 * @param count - How many there are.
 * @param singular - The noun for one.
 * @param plural - The noun for any other count. Default: the singular with an "s".
 */
export const countOf = (count: number, singular: string, plural = `${singular}s`): string =>
  `${count} ${count === 1 ? singular : plural}`;
