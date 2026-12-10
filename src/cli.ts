#!/usr/bin/env node
import { main } from "./run";

process.exitCode = await main(process.argv.slice(2), process);
