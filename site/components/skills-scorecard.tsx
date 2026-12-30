import type { CSSProperties } from "react";
import { agentKey, pillarTaskCap, type Pillar } from "../src/board";
import { agentLabel, modelLabel, names } from "../src/labels";
import type { Selection } from "../src/selection";
import { averageChange, skillsModels, skillsPair, type SkillsShell } from "../src/skills";
import { upliftTone } from "./knowledge-uplift";
import { ModelLabel } from "./model-label";
import { money } from "./scores";

const list = new Intl.ListFormat("en");
const one = (value: number) => value.toFixed(1);
const sign = (value: number) => value > 0 ? "+" : value < 0 ? "−" : "";
// Average scores and their change, as the scorecard and its drawer write them.
export const averagePercent = (score: number | null) => score === null ? "–" : `${one(score * 100)}%`;
export const signedTenths = (delta: number) => `${sign(delta)}${one(Math.abs(delta))}`;

type Pair = ReturnType<typeof skillsPair>;

function Change({ label, model, pair: { agent, skills }, widest, onOpen }: { label: string; model: string; pair: Pair; widest: number; onOpen: () => void }) {
  if (agent.score === null || skills.score === null) return <span className="skills-score" data-empty>–</span>;
  const delta = averageChange(agent.score, skills.score), before = averagePercent(agent.score), after = averagePercent(skills.score);
  return <button type="button" className="skills-score" data-tone={upliftTone(delta)} onClick={onOpen}
    aria-label={`${label}, ${model}. Agent ${before}, Agent + Skills ${after}, ${signedTenths(delta)}pp. Open details.`}>
    <b>{signedTenths(delta)}<small>pp</small></b>
    <span className="skills-track"><i style={{ "--size": `${(Math.abs(delta) / widest * 50).toFixed(1)}%` } as CSSProperties} /></span>
    <span className="skills-values">{before} → {after}</span>
  </button>;
}

function Cost({ model, pair: { agent: { cost: before }, skills: { cost: after } } }: { model: string; pair: Pair }) {
  if (before === null || after === null) return <span className="skills-score" data-empty>–</span>;
  const percent = before === 0 ? null : Math.round((after / before - 1) * 100), text = percent === null ? "–" : `${sign(percent)}${Math.abs(percent)}%`;
  return <div className="skills-score" role="img" aria-label={`Cost, ${model}. Agent ${money(before)}, Agent + Skills ${money(after)}, ${text}.`}>
    <b>{text}</b><span className="skills-values">{money(before)} → {money(after)}</span></div>;
}

export function SkillsScorecard({ shell, active, onSelect }: { shell: SkillsShell; active: readonly Pillar[]; onSelect: (selection: Selection) => void }) {
  const { standings, unpriced, trials, boardTrials } = shell;
  const rows = skillsModels(shell).map(({ agent, openWeight }) => {
    const pairs: Record<string, Pair> = { overall: skillsPair(shell, agent) };
    for (const pillar of active) pairs[pillar] = skillsPair(shell, agent, pillar);
    return { agent, openWeight, pairs };
  });
  const columns = [["overall", "Overall"], ...active.map((pillar) => [pillar, names[pillar]])];
  // The bars share one scale, so they compare across the whole table.
  const widest = Math.max(1, ...rows.flatMap(({ pairs }) => Object.values(pairs).map((pair) =>
    pair.agent.score === null || pair.skills.score === null ? 0 : Math.abs(averageChange(pair.agent.score, pair.skills.score)))));
  const groups = [{ name: "Open-weight models", rows: rows.filter((row) => row.openWeight) }, { name: "Frontier models", rows: rows.filter((row) => !row.openWeight) }];
  const more = trials.more.map(({ pillars, count, agents }) => `${count} on ${list.format(pillars.map((pillar) => names[pillar]))} for ${list.format(agents.map((agent) => modelLabel(agent.model)))}`);
  return <section className="results-section" aria-label="Scorecard"><h2>Scorecard</h2>
    <div className="table-shell"><table className="skills-scorecard"><caption className="sr-only">Change from Agent to Agent + Skills for each model</caption>
      <thead><tr><th scope="col">Model<small>harness · effort</small></th>
        {columns.map(([key, name]) => <th scope="col" key={key}>{name}{key !== "overall" && <small>{standings.pillars[key as Pillar].tasks} tasks</small>}</th>)}
        <th scope="col">Cost<small>API prices</small></th></tr></thead>
      {groups.filter((group) => group.rows.length).map((group) => <tbody key={group.name}>
        <tr className="pillar-band"><th scope="colgroup" colSpan={columns.length + 2}><span className="band-label">{group.name}</span></th></tr>
        {group.rows.map(({ agent, pairs }) => <tr key={agentKey(agent)}>
          <th scope="row"><ModelLabel agent={agent} cost={null} tokens={null} subscription={false} showSpend={false} /></th>
          {columns.map(([key, name]) => <td key={key} data-label={name}><Change label={name} model={agentLabel(agent)} pair={pairs[key]} widest={widest}
            onOpen={() => onSelect({ agent, mode: "skills", pillar: key === "overall" ? undefined : key as Pillar })} /></td>)}
          <td data-label="Cost"><Cost model={agentLabel(agent)} pair={pairs.overall} /></td>
        </tr>)}
      </tbody>)}</table>
      <p className="table-note">Changes are Agent → Agent + Skills in percentage points (pp), rounded from the exact scores. Overall weights each pillar by task count, up to {pillarTaskCap}.
        {trials.least < 5 && ` n = ${trials.least} per task and mode${more.length ? ` (${more.join("; ")})` : ""}, so small changes can be noise.`}
        {trials.most > boardTrials && ` The main board counts at most ${boardTrials} per task, so its scores can differ where this page counts more.`}
        {` Cost adds up the same number of trials in both modes${unpriced > 0 ? `, without ${unpriced} whose cost was not recorded` : ""}. Click any score to see its tasks.`}</p></div>
  </section>;
}
