"use client";

import { useMemo } from "react";
import { preload } from "react-dom";
import { agentKey, type BoardData } from "../src/board";
import { readMatrix } from "../src/payload";
import { boardShell, type BoardShell } from "../src/standings";
import { fileStore, useFile, type FileState, type FileStore } from "./data-file";

// Every task's scores and instruction, shared by the board and Compare.
export const boards = fileStore<BoardData>((file) => readMatrix(file));

export interface LoadedBoard {
  shell: Omit<BoardShell, "matrix">;
  // Undefined until the matrix file loads.
  board: BoardData | undefined;
  state: FileState;
  retry: () => void;
}

// A page and a file from different builds disagree on what they count.
const agrees = ({ demo, counts, standings }: BoardShell, board: BoardData) => {
  const said = [demo, counts.evals, counts.agents, counts.runs, ...standings.agents.map(agentKey)];
  const held = [board.demo, board.counts.evals, board.counts.agents, board.counts.runs, ...board.tables.agent.agents.map(agentKey)];
  return said.length === held.length && said.every((value, index) => value === held[index]);
};

// A static page's shell, with the rest of the board once its file loads. A board built from rows is whole already.
// The skills page passes its own store, since its files sit in another folder.
export function useBoard(data: BoardData | BoardShell, store: FileStore<BoardData> = boards): LoadedBoard {
  const page = "matrix" in data ? data : undefined, whole = "matrix" in data ? undefined : data;
  // The page's HTML starts the file beside its scripts. A plain fetch() from the same site picks up an anonymous
  // cross-origin preload, and no other kind. Called from a page's server component, it would also run on every page that
  // links to this one, because Next prefetches those.
  if (page) preload(page.matrix, { as: "fetch", crossOrigin: "anonymous" });
  const { file, state, retry } = useFile(store, page?.matrix);
  const shell = useMemo(() => page ?? boardShell(whole!), [page, whole]);
  if (!page) return { shell, board: whole, state, retry };
  return file && !agrees(page, file) ? { shell, board: undefined, state: "stale", retry } : { shell, board: file, state, retry };
}
