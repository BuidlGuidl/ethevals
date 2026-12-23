import { loadBoard } from "../src/load";
import { splitBoard } from "../src/split";
import Board from "./board";

// The rest of the board and the trial details come from /data/, which scripts/build.ts writes.
export default function Page() {
  return <Board data={splitBoard(loadBoard()).shell} />;
}
