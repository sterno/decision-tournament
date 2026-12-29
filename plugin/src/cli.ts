import { z } from "zod";
import { main } from "./decide.ts";

try {
  main(process.argv.slice(2));
} catch (e) {
  console.error(e instanceof z.ZodError ? z.prettifyError(e) : e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
}
