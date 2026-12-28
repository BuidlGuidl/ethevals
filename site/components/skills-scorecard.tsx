import type { CSSProperties } from "react";
import { agentKey, pillarTaskCap, type Pillar } from "../src/board";
import { agentLabel, names } from "../src/labels";
import { skillsModels, type SkillsShell } from "../src/skills";
import { overallStanding, type Standing } from "../src/standings";
import { upliftTone } from "./knowledge-uplift";
import { ModelLabel } from "./model-label";
import { money } from "./scores";

const one = (value: number) => value.toFixed(1);
const sign = (value: number) => value > 0 ? "+" : value < 0 ? "−" : "";

// A change between two average scores, in tenths of a point: averages move by less than a whole one. It rounds once, from
// the exact scores, and a change that rounds to zero has no sign.
const change = (agent: number, skills: number) => Math.round((skills - agent) * 1000) / 10;

type Pair = { agent: Standing; skills: Standing };

function Change({ label, model, pair: { agent, skills }, widest }: { label: string; model: string; pair: Pair; widest: number }) {
  if (agent.score === null || skills.score === null) return <span className="skills-score" data-empty>–</span>;
  const delta = change(agent.score, skills.score), before = one(agent.score * 100), after = one(skills.score * 100);
  return <div className="skills-score" data-tone={upliftTone(delta)} role="img"
    aria-label={`${label}, ${model}. Agent ${before}%, Agent + Skills ${after}%, ${sign(delta)}${one(Math.abs(delta))}pp.`}>
    <b>{sign(delta)}{one(Math.abs(delta))}<small>pp</small></b>
    <span className="skills-track"><i style={{ "--size": `${(Math.abs(delta) / widest * 50).toFixed(1)}%` } as CSSProperties} /></span>
    <span className="skills-values">{before}% → {after}%</span>
  </div>;
}

function Cost({ model, pair: { agent: { cost: before }, skills: { cost: after } } }: { model: string; pair: Pair }) {
  if (before === null || after === null) return <span className="skills-score" data-empty>–</span>;
  const percent = before === 0 ? null : Math.round((after / before - 1) * 100), text = percent === null ? "–" : `${sign(percent)}${Math.abs(percent)}%`;
  return <div className="skills-score" role="img" aria-label={`Cost, ${model}. Agent ${money(before)}, Agent + Skills ${money(after)}, ${text}.`}>
    <b>{text}</b><span className="skills-values">{money(before)} → {money(after)}</span></div>;
}

export function SkillsScorecard({ shell, active }: { shell: SkillsShell; active: readonly Pillar[] }) {
  const { standings, skills, unpriced, counts } = shell;
  const rows = skillsModels(shell).map(({ agent, index, openWeight }) => {
    const pairs: Record<string, Pair> = { overall: { agent: overallStanding(standings, index, active), skills: overallStanding(skills, index, active) } };
    for (const pillar of active) pairs[pillar] = { agent: standings.pillars[pillar].models[index], skills: skills.pillars[pillar].models[index] };
    return { agent, openWeight, pairs };
  });
  const columns = [["overall", "Overall"], ...active.map((pillar) => [pillar, names[pillar]])];
  // The bars share one scale, so they compare across the whole table.
  const widest = Math.max(1, ...rows.flatMap(({ pairs }) => Object.values(pairs).map((pair) =>
    pair.agent.score === null || pair.skills.score === null ? 0 : Math.abs(change(pair.agent.score, pair.skills.score)))));
  const groups = [{ name: "Open-weight models", rows: rows.filter((row) => row.openWeight) }, { name: "Frontier models", rows: rows.filter((row) => !row.openWeight) }];
  const each = counts.runs / (counts.evals * counts.agents * 2);
  return <section className="results-section" aria-label="Scorecard"><h2>Scorecard</h2>
    <div className="table-shell"><table className="skills-scorecard"><caption className="sr-only">Change from Agent to Agent + Skills for each model</caption>
      <thead><tr><th scope="col">Model<small>harness · effort</small></th>
        {columns.map(([key, name]) => <th scope="col" key={key}>{name}{key !== "overall" && <small>{standings.pillars[key as Pillar].tasks} tasks</small>}</th>)}
        <th scope="col">Cost<small>API prices</small></th></tr></thead>
      {groups.filter((group) => group.rows.length).map((group) => <tbody key={group.name}>
        <tr className="pillar-band"><th scope="colgroup" colSpan={columns.length + 2}><span className="band-label">{group.name}</span></th></tr>
        {group.rows.map(({ agent, pairs }) => <tr key={agentKey(agent)}>
          <th scope="row"><ModelLabel agent={agent} cost={null} tokens={null} subscription={false} showSpend={false} /></th>
          {columns.map(([key, name]) => <td key={key} data-label={name}><Change label={name} model={agentLabel(agent)} pair={pairs[key]} widest={widest} /></td>)}
          <td data-label="Cost"><Cost model={agentLabel(agent)} pair={pairs.overall} /></td>
        </tr>)}
      </tbody>)}</table>
      <p className="table-note">Changes are Agent → Agent + Skills in percentage points (pp), rounded from the exact scores. Overall weights each pillar by task count, up to {pillarTaskCap}.
        {Number.isInteger(each) && each < 5 && ` n = ${each} per task and mode, so small changes can be noise.`}
        {unpriced > 0 && ` Cost leaves out ${unpriced} ${unpriced === 1 ? "trial" : "trials"} without a recorded cost.`}</p></div>
  </section>;
}
