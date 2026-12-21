import { modes, type Mode } from "./board";

// Older links name the modes by their earlier names.
const aliases: Record<string, Mode> = { internet: "agent", vanilla: "model-only" };

export const canonicalMode = (value: unknown): Mode | undefined => {
  if (typeof value !== "string") return undefined;
  const mode = Object.hasOwn(aliases, value) ? aliases[value] : value;
  return modes.find((item) => item === mode);
};
