"use client";

import Link from "next/link";
import { useMemo } from "react";
import { agentKey, pillars, type BoardData, type Agent, type Pillar } from "../../src/board";
import { readMode } from "../../src/modes";
import { Configuration } from "../../components/configuration";
import { modeHints, names } from "../../src/labels";
import { ModeToggle } from "../../components/mode-toggle";
import { Hint, RefusalMark, formulas, percent, pp } from "../../components/scores";
import { ignoreRefusals, refusalLines, refusals, tableHasRefusals } from "../../src/refusals";
import { RefusalSwitch } from "../../components/refusal-controls";
import { TooltipProvider } from "../../components/ui/tooltip";
import { ToggleGroup, ToggleGroupItem } from "../../components/ui/toggle-group";
import { ignoringRefusals, updateQuery, useQuery } from "../../components/url-state";
import { reroutedIn, routeBoard } from "../../components/reroute-prototype/data";
import { CompareMark, labelByline, readVariant, variantParam, VariantPicker } from "../../components/reroute-prototype/variants";

export default function Compare({ data: base }: { data: BoardData }) {
  const query = useQuery();
  const ignored = useMemo(() => ignoreRefusals(base), [base]);
  const ignoring = ignoringRefusals(query);
  const variant = readVariant(query.get("variant"));
  const scored = ignoring ? ignored : base;
  // Reroute prototype: ?variant=none leaves the page as it is today.
  const data = useMemo(() => variant === "none" ? scored : routeBoard(scored), [scored, variant]);
  const mode = readMode(query.get("mode"));
  const table = data.tables[mode];
  const refusal = (agent: Agent, scope: "overall" | Pillar) => {
    const info = refusals(ignored.tables[mode], agentKey(agent), scope);
    return info.refused ? refusalLines(info, ignoring) : undefined;
  };
  // Each label stands for its whole row, so it shows the row's total.
  const rowCost = (agent: Agent) => ({ cost: table.summaries[agentKey(agent)].cost, tokens: table.summaries[agentKey(agent)].tokens, plan: table.summaries[agentKey(agent)].plan });
  const keys = table.agents.map(agentKey);
  const defaults = [...table.agents].sort((a, b) => (table.summaries[agentKey(b)].scores.overall ?? -1) - (table.summaries[agentKey(a)].scores.overall ?? -1)).slice(0, 3).map(agentKey);
  const chosen = query.has("pick") ? parseSelection(query.get("pick"), keys) : defaults;
  const selected = chosen.map((key) => table.agents.find((agent) => agentKey(agent) === key)!);
  const metrics: { label: string; formula: string[]; value: (agent: Agent) => number | null; format: (value: number | null) => string; className?: string; scope?: "overall" | Pillar }[] = [
    { label: "Overall", formula: formulas.overall, value: (agent) => table.summaries[agentKey(agent)].scores.overall, format: percent, scope: "overall" },
    ...pillars.map((pillar) => ({ label: names[pillar], formula: formulas.pillar, value: (agent: Agent) => table.summaries[agentKey(agent)].scores[pillar], format: percent, className: `pillar-${pillar}`, scope: pillar })),
    ...(mode === "skills" ? [{ label: "Lift from skills", formula: formulas.lift, value: (agent: Agent) => data.lifts[agentKey(agent)]?.overall ?? null, format: pp }] : []),
  ];
  return <TooltipProvider delayDuration={200}><main id="main" className="page compare-page">
    {data.demo && <aside className="banner"><strong>Demo data</strong> · Invented results for a board preview.</aside>}
    <div className="section-head"><h1>Compare configurations</h1><Link className="text-link" href={`/?mode=${mode}${ignoring ? "&refusals=ignore" : ""}${variantParam(query)}`}>← Back to results</Link></div>
    <div className="toolbar"><ModeToggle mode={mode} onChange={(value) => updateQuery({ mode: value, pick: JSON.stringify(chosen) })} />

      <p className="muted">{modeHints[mode]}</p>{(tableHasRefusals(base.tables[mode]) || ignoring) && <RefusalSwitch ignoring={ignoring} />}</div>
    {table.agents.length > 0 && <details className="compare-picker" open><summary>Change configurations <span>{chosen.length} of 5 selected</span></summary>
      <ToggleGroup type="multiple" className="configuration-picks grid border-0" value={chosen}
      onValueChange={(values) => { if (values.length <= 5) updateQuery({ pick: JSON.stringify(values) }); }} aria-label="Configurations to compare">
      {table.agents.map((agent) => <ToggleGroupItem key={agentKey(agent)} value={agentKey(agent)} className="justify-start text-left data-[state=on]:bg-accent/10 data-[state=on]:text-ink data-[state=on]:border-accent" disabled={!chosen.includes(agentKey(agent)) && chosen.length >= 5}>
        <Configuration agent={agent} {...rowCost(agent)} /></ToggleGroupItem>)}
    </ToggleGroup></details>}
    {selected.length ? <div className="table-shell"><div className="table-scroll" role="region" tabIndex={0} aria-label="Configuration comparison">
      <table className="comparison"><caption className="sr-only">Compare scores for selected configurations</caption><thead><tr><th scope="col">Score</th>
        {selected.map((agent) => <th scope="col" key={agentKey(agent)}><Configuration agent={agent} {...rowCost(agent)}
          byline={labelByline(variant, reroutedIn(table, agentKey(agent), "overall"))} /></th>)}</tr></thead>
        <tbody>{metrics.map((metric) => {
          const values = selected.map(metric.value), scored = values.filter((value): value is number => value !== null);
          const best = Math.max(...scored);
          return <tr key={metric.label} className={metric.className}><th scope="row">{metric.label}</th>{values.map((value, index) => {
            const note = metric.scope && refusal(selected[index], metric.scope);
            return <td key={agentKey(selected[index])} className={scored.length > 1 && value !== null && value === best ? "best" : ""}>
              <Hint text={metric.formula}><span tabIndex={0}>{metric.format(value)}</span></Hint>{note && <RefusalMark lines={note} inline />}
              {metric.scope && <CompareMark variant={variant} hits={reroutedIn(table, agentKey(selected[index]), metric.scope)} />}</td>;
          })}</tr>;
        })}</tbody></table></div><div className="table-note">Highest scores are highlighted when at least two configurations have scores. Missing scores show –.</div></div> :
      <div className="empty"><h3>{table.agents.length ? "Select configurations to compare" : "No configurations yet"}</h3><p>{table.agents.length ? 'Open "Change configurations" to choose whose scores to compare.' : "Scores will appear when results are published."}</p></div>}
  </main><VariantPicker variant={variant} /></TooltipProvider>;
}

// Ignore malformed or stale configuration links without hiding the page.
function parseSelection(value: string | null, keys: string[]): string[] {
  try { const parsed: unknown = JSON.parse(value ?? "[]");
    return Array.isArray(parsed) ? [...new Set(parsed.filter((key): key is string => typeof key === "string" && keys.includes(key)))].slice(0, 5) : [];
  } catch { return []; }
}
