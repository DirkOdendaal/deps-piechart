import { afterEach, describe, expect, it, vi } from "vitest";

import pkg from "../package.json" with { type: "json" };

afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = undefined;
});

describe("cli", () => {
  it("runs the command with the process's arguments and sets the exit code", async () => {
    const write = vi.spyOn(process.stdout, "write").mockReturnValue(true);

    vi.spyOn(process, "argv", "get").mockReturnValue(["node", "deps-piechart", "--version"]);

    await import("../src/cli");

    expect(write).toHaveBeenCalledWith(`${pkg.version}\n`);
    expect(process.exitCode).toBe(0);
  });
});
