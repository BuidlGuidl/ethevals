import { agentKey, withoutSecurity } from "../src/board";
import { agentLabel, names } from "../src/labels";
import { loadBoard } from "../src/load";

const board = loadBoard();
const score = (value: number | null) => value === null ? "–" : (value * 100).toFixed(1);

for (const { tables } of [board, withoutSecurity(board)]) {
  const { agents, summaries, visible, pillars } = tables.internet;
  const ranked = [...agents].sort((a, b) =>
    (summaries[agentKey(b)].scores.overall ?? -1) - (summaries[agentKey(a)].scores.overall ?? -1));
  const count = visible.reduce((total, pillar) => total + pillars[pillar].evals.length, 0);
  console.log(`\nInclude Security ${visible.includes("security") ? "on" : "off"} (${count} tasks)\n`);
  console.log(`| Configuration | Overall | ${visible.map((pillar) => names[pillar]).join(" | ")} |`);
  console.log(`| --- |${" ---: |".repeat(visible.length + 1)}`);
  for (const agent of ranked) {
    const key = agentKey(agent);
    const { scores } = summaries[key];
    const cells = visible.map((pillar) => {
      const { refused, total } = pillars[pillar].cells[key];
      const ratio = pillar === "security" && refused ? ` (${refused}/${total} refused)` : "";
      return score(scores[pillar]) + ratio;
    });
    console.log(`| ${agentLabel(agent)} | ${score(scores.overall)} | ${cells.join(" | ")} |`);
  }
}
