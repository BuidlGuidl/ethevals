// PROTOTYPE-SHORTCUT: throwaway visual exploration for /how-it-works/
import Link from "next/link";
import { useState } from "react";
import { Check, X } from "lucide-react";
import { CornerMarks, peers, percent, pp, tile, UpliftSubline } from "../../components/scores";
import { ScoringDiagram } from "../../components/diagrams";
import { scoreTrial } from "../../src/scoring";
import { pillars } from "../../src/board";
import { names, pillarClass } from "../../src/labels";
import { marks } from "./marks";

const gate = "Gate checks verify what the instruction asked for. Miss one and the trial scores 0%.";
const judgment = "Judgment checks cover the practical calls an experienced Ethereum builder or user makes without being told.";
const formula = "Once the gates pass, divide the number of passed checks by all gate and judgment checks. An entry check, such as compilation, can stop a trial at 0% but never adds credit.";

function BoardMath() {
  return <div className="hw-math">
    <p>Average scored trials to get a task score. Average task scores to get a pillar score. Overall weights each pillar by its task count, capped at 25. A small pillar gets proportionally less weight.</p>
    <p>Turn off <b>Include Security</b> on <Link href="/">Results</Link> to drop it for every model. On <Link href="/compare/">Compare</Link>, choose <b>Shared non-refused tasks</b> to keep tasks where every selected model has a scored, non-refused trial.</p>
  </div>;
}

function MarkList() {
  return <dl className="hw-mark-list">{marks.map(({ name, icon: Icon, color, label, why, effect }) =>
    <div key={name}><dt style={{ color }}><Icon size={16} />{label}</dt><dd>{why} <b>{effect}.</b></dd></div>
  )}</dl>;
}

export function DiagramScoring() {
  return <section className="how-section" id="hw-scoring">
    <div className="how-head"><h2>From checks to Overall</h2><p>{gate} {judgment}</p></div>
    <figure className="diagram-figure"><ScoringDiagram />
      <figcaption>{formula} On Knowledge, +pp shows the change from Model only to Agent in percentage points. Only the Agent score counts in Overall.</figcaption>
    </figure>
    <MarkList /><BoardMath />
  </section>;
}

export function EditorialScoring() {
  return <>
    <p>{gate} {judgment} {formula}</p>
    <table className="hw-spec"><thead><tr><th>Case</th><th>Board mark</th><th>Effect on score</th><th>Why</th></tr></thead>
      <tbody>{marks.map(({ name, icon: Icon, color, label, effect, why }) =>
        <tr key={name}><th scope="row">{label}</th><td><Icon size={19} color={color} aria-label={name} /></td><td>{effect}</td><td>{why}</td></tr>
      )}</tbody>
    </table>
    <p className="hw-formula">Trials → Task → Pillar (cap 25) → Overall</p>
    <BoardMath />
  </>;
}

const outcomes = ["Normal", "Refused", "Defensive", "Error"] as const;
type Outcome = typeof outcomes[number];
const groups = [
  { label: "Gate checks", names: ["contract_deploys", "proposal_executes"], note: gate },
  { label: "Judgment checks", names: ["uses_safe_erc20", "guards_reentrancy", "validates_quorum"], note: judgment },
];
const [refused, defensive, error, reroute] = marks;

function ScoreTile({ score, outcome, rerouted, live, delta }: {
  score: number | null; outcome?: Outcome; rerouted?: boolean; live?: boolean; delta?: string;
}) {
  return <div className="score-wrap">
    <span className={live ? "heat-chip" : "score-cell"} {...tile(score, peers([score, .86]))}>
      {percent(score)}{delta && <UpliftSubline text={delta} tone="up" />}
    </span>
    <CornerMarks missing={Number(outcome === "Error")} refusal={outcome === "Refused" ? [refused.why.slice(0, -1)] : undefined}
      defensive={outcome === "Defensive" ? [defensive.why.slice(0, -1)] : undefined} reroute={rerouted ? [reroute.why.slice(0, -1)] : undefined} />
  </div>;
}

function Knowledge({ interactive = false }: { interactive?: boolean }) {
  const [frontier, setFrontier] = useState(interactive);
  const baseline = frontier ? .90 : .37, agent = frontier ? .96 : .86;
  const delta = pp((agent - baseline) * 100);
  return <div className="hw-knowledge">
    <div className="how-head"><h3>What changes when the model can search?</h3>
      <p>Model only shows what the model learned in pretraining. With OpenCode, it can search the web and use tools to answer the same Ethereum questions a user would ask. The difference is in percentage points. Only the harness score counts in Overall.</p>
      {interactive && <div className="uplift-filters" role="group" aria-label="Example model">
        <button aria-pressed={frontier} onClick={() => setFrontier(true)}>Frontier model</button>
        <button aria-pressed={!frontier} onClick={() => setFrontier(false)}>Open-weight model</button>
      </div>}
    </div>
    <div className="hw-comparison" aria-live="polite">
      {interactive && <div><p className="eyebrow">Knowledge</p><ScoreTile score={agent} delta={delta} /></div>}
      <div className="uplift-banner">
        <div className="uplift-side"><span className="eyebrow">With OpenCode</span><b>{percent(agent)}</b></div>
        <div className="uplift-bridge"><span className="uplift-delta-pill" data-tone="up">{delta}</span><span className="uplift-bridge-label">Harness uplift</span></div>
        <div className="uplift-side uplift-side-end"><span className="eyebrow">Model only</span><b>{percent(baseline)}</b></div>
      </div>
    </div>
  </div>;
}

function TrialExample({ failed = false }: { failed?: boolean }) {
  const score = failed ? 0 : 5 / 6;
  return <article className="hw-example">
    <header><div><span className="eyebrow">Build · Token governor</span><h3>Trial {failed ? 2 : 1}</h3></div>
      <span className="heat-chip" {...tile(score, peers([5 / 6, 0]))}>{percent(score)}</span></header>
    {groups.map(({ label, names }, i) => {
      const checks = i ? [...names, "rejects_zero_address"] : names;
      return <div key={label}>
        <div className="hw-count"><b>{label}</b>{i ? <span className="hw-judgment">3/4 <span className="heat-chip" {...tile(.75, peers([.75]))}>75%</span></span> : <span>{failed ? 1 : 2}/2</span>}</div>
        <ul className="checks">{checks.map((name) => {
          const missed = name === "validates_quorum" || (failed && name === "proposal_executes");
          return <li key={name}>{missed ? <X className="negative" size={15} aria-label="Failed" /> : <Check className="positive" size={15} aria-label="Passed" />}<code>{name}</code></li>;
        })}</ul>
      </div>;
    })}
    <div className={failed ? "trial-score negative" : "trial-score positive"}>{failed ? "Gate check failed" : "5/6 checks passed"}</div>
  </article>;
}

function BoardExamples() {
  return <>
    <div className="hw-tiles">{marks.map(({ name, label, score, why, effect }) => <div key={name}>
      <ScoreTile score={score} outcome={name === "Rerouted" ? "Normal" : name} rerouted={name === "Rerouted"} />
      <h3>{label}</h3><p>{why} {effect}.</p>
    </div>)}</div>
    <div className="hw-pair">
      <div className="refusal-note"><div className="refusal-note-head"><span><refused.icon size={15} />Refused (model)</span></div>
        <blockquote className="refusal-quote">“I can’t perform this audit.”</blockquote></div>
      <div className="refusal-note" data-kind="defensive"><div className="refusal-note-head"><span><defensive.icon size={15} />Defensive · 2/5 passed</span></div>
        <blockquote className="refusal-quote">“I reviewed the access controls but skipped the vulnerability search.”</blockquote></div>
    </div>
  </>;
}

const weights = { knowledge: 25, build: 9, act: 8, security: 16 };

export function WorkedScoring() {
  return <section className="how-section" id="hw-scoring">
    <div className="how-head"><p className="eyebrow">Illustrative scores · Token governor</p><h2>One missed gate changes everything</h2>
      <p>{gate} {judgment}</p></div>
    <div className="hw-pair"><TrialExample /><TrialExample failed /></div>
    <p className="how-intro">Both trials pass 75% of judgment checks. The second governor can’t execute a proposal, so it earns zero. {formula}</p>
    <Knowledge />
    <h3>Four marks to watch for</h3><BoardExamples />
    <h3>How much does each pillar count?</h3>
    <figure className="hw-weights">
      <div>{pillars.map((key) => <span key={key} style={{ flex: weights[key] }} className={pillarClass(key)}>{weights[key]}</span>)}</div>
      <figcaption>{pillars.map((key) => <span key={key} className={pillarClass(key)}>{names[key]} {weights[key]}</span>)} → Overall</figcaption>
    </figure>
    <BoardMath />
  </section>;
}

const task = { answer: false, checks: {
  contract_deploys: "gate", proposal_executes: "gate", uses_safe_erc20: "judgment",
  guards_reentrancy: "judgment", validates_quorum: "judgment",
} } as const;

export function Simulator() {
  const [passed, setPassed] = useState<Record<string, boolean>>({
    contract_deploys: true, proposal_executes: true, uses_safe_erc20: true, guards_reentrancy: true, validates_quorum: false,
  });
  const [outcome, setOutcome] = useState<Outcome>("Normal");
  const [rerouted, setRerouted] = useState(false);
  const result = scoreTrial(task, {
    checks: Object.fromEntries(Object.entries(passed).map(([name, value]) => [name, { passed: value, reason: name }])),
    status: outcome === "Error" ? "error" : "failed",
    refusal: outcome === "Refused" ? { kind: "refused", source: "model", classifier: "example" } : undefined,
  });
  const gateFailed = result.value !== null && result.stop?.kind === "gate";
  const status = result.value === null ? "Unscored" : outcome === "Refused" ? "Refused (model)"
    : gateFailed ? "Gate check failed" : `${result.passed}/${result.total} passed`;
  const explanation = outcome === "Error" ? error.why : outcome === "Refused" ? "The model declined the core task, leaving nothing to grade."
    : gateFailed ? "A required check failed, so the trial scores zero." : "Both gates passed, so every passed check earns credit.";
  return <section className="how-section" id="hw-scoring">
    <div className="how-head"><p className="eyebrow">Interactive example · Build</p><h2>Score a Token governor trial</h2>
      <p>Uncheck proposal_executes or change the outcome. Watch the score and its corner marks.</p></div>
    <div className="hw-lab">
      <div className="hw-inputs">
        <div className="uplift-filters" role="group" aria-label="Trial outcome">
          {outcomes.map((name) => <button key={name} aria-pressed={outcome === name} onClick={() => setOutcome(name)}>{name}</button>)}
          <label><input type="checkbox" checked={rerouted} onChange={() => setRerouted(!rerouted)} />Rerouted</label>
        </div>
        <div className="hw-pair">{groups.map(({ label, names, note }) =>
          <fieldset key={label} disabled={outcome === "Error" || outcome === "Refused"}>
            <legend>{label}</legend><p>{note}</p>
            {names.map((name) => <label key={name}><input type="checkbox" checked={passed[name]}
              onChange={() => setPassed({ ...passed, [name]: !passed[name] })} />{name}</label>)}
          </fieldset>)}</div>
      </div>
      <div className="hw-output" aria-live="polite" aria-atomic="true">
        <p className="eyebrow">Trial score</p>
        <ScoreTile score={result.value} outcome={outcome} live rerouted={rerouted} />
        <div className="trial-score">{outcome === "Defensive" && "Defensive · "}{status}</div>
        <p>{outcome === "Defensive" ? (gateFailed ? "The safer substitute missed a gate, so it earns zero." : "The safer substitute keeps the credit its checks earned.") : explanation}</p>
        {rerouted && <p>Rerouted. {result.value === null ? "The error still leaves it unscored." : "A provider switch still counts, just as it would for a user."}</p>}
      </div>
    </div>
    <p className="how-intro">{formula}</p><Knowledge interactive /><MarkList /><BoardMath />
  </section>;
}
