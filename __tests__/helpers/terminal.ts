import { EventEmitter } from "node:events";

/** A keyboard for tests: `press` sends keys the way a terminal does. */
export class FakeInput extends EventEmitter {
  isTTY = true;
  rawModes: Array<boolean> = [];
  setRawMode(mode: boolean): this {
    this.rawModes.push(mode);

    return this;
  }
  resume(): this {
    return this;
  }
  pause(): this {
    return this;
  }
  press(sequence: string): void {
    this.emit("data", Buffer.from(sequence));
  }
}

/**
 * Replays terminal output onto a grid of lines, handling the few escape codes the chart uses:
 * cursor up (A), clear to end of line (K), clear below (J), \r and \n. Other codes are ignored.
 * This shows what the user would actually see, which is what the redraw logic must get right.
 */
export const replay = (output: string): string => {
  let lines: Array<string> = [""];
  let normalScreen: Array<string> | undefined;
  let row = 0;
  let col = 0;
  // eslint-disable-next-line no-control-regex -- parsing ANSI escape codes is the point
  const tokens = output.match(/\u001B\[[?0-9;]*[A-Za-z]|\r|\n|[^\u001B\r\n]+/g) ?? [];

  for (const token of tokens) {
    const line = lines[row] ?? "";

    if (token === "\r") {
      col = 0;
    } else if (token === "\n") {
      row++;
      col = 0;
      lines[row] ??= "";
    } else if (token === "\u001B[?1049h") {
      normalScreen = lines;
      lines = [""];
      row = 0;
      col = 0;
    } else if (token === "\u001B[?1049l") {
      lines = normalScreen ?? [""];
      normalScreen = undefined;
      row = Math.max(0, lines.length - 1);
      col = lines[row]?.length ?? 0;
    } else if (token.startsWith("\u001B[")) {
      const command = token.at(-1);
      const args = token.slice(2, -1);
      const amount = Number(args) || 1;

      if (command === "A") {
        row = Math.max(0, row - amount);
      } else if (command === "H") {
        const [newRow = 1, newCol = 1] = args.split(";").map((part) => Number(part) || 1);

        row = newRow - 1;
        col = newCol - 1;

        for (let index = lines.length; index <= row; index++) {
          lines[index] = "";
        }
      } else if (command === "K") {
        lines[row] = line.slice(0, col);
      } else if (command === "J" && args === "2") {
        lines = lines.map(() => "");
      } else if (command === "J") {
        lines[row] = line.slice(0, col);
        lines.length = row + 1;
      }
    } else {
      lines[row] = line.slice(0, col).padEnd(col) + token + line.slice(col + token.length);
      col += token.length;
    }
  }

  return lines.join("\n");
};

/** A terminal screen for tests, which records everything written to it. */
export class FakeOutput extends EventEmitter {
  columns = 120;
  rows = 60;
  written = "";
  write(text: string): boolean {
    this.written += text;

    return true;
  }
  /** What the terminal would show right now. */
  screen(): string {
    return replay(this.written);
  }
}
