import { loadBoard } from "../../src/load";
import { pageMetadata } from "../../src/metadata";
import { splitBoard, withoutInstructions } from "../../src/split";
import Compare from "./compare";

export const metadata = pageMetadata("Compare models · ETH Evals", "/compare/");
export default function Page() { return <Compare data={withoutInstructions(splitBoard(loadBoard()).page)} />; }
