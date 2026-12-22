import { loadBoard } from "../src/load";
import { splitBoard } from "../src/split";
import Board from "./board";

// The drawer fetches each task's instruction and trial details from /data/tasks/, which scripts/build.ts writes.
export default function Page() {
  return <Board data={splitBoard(loadBoard()).page} />;
}
