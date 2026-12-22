"use client";

// PROTOTYPE-SHORTCUT: throwaway visual exploration for /how-it-works/
import { BookOpen, CodeXml, ShieldCheck, Wallet } from "lucide-react";
import { CopyPromptButton } from "../../components/copy-prompt-button";
import { PipelineDiagram, RunDiagram } from "../../components/diagrams";
import { PrototypeSwitcher, prototypeVariant } from "../../components/prototype-switcher";
import { TooltipProvider } from "../../components/ui/tooltip";
import { useQuery } from "../../components/url-state";
import { pillars } from "../../src/board";
import { names, pillarClass } from "../../src/labels";
import { repo, runGuideUrl } from "../../src/repo";
import { DiagramScoring, EditorialScoring, Simulator, WorkedScoring } from "./scoring";

const scope = {
  knowledge: "Ethereum Q&A. Compare what the model learned in pretraining with how it answers real questions using its harness, tools and web search.",
  build: "Ship working contracts, frontends or backends in a real environment. Open-ended tasks test both the request and engineering judgment.",
  act: "Do real onchain work on a fresh local chain or a mainnet fork. Tests verify what actually changed onchain.",
  security: "Protect protocols, apps and users from real loss. We start with smart contract audits. A judge checks which known vulnerabilities the agent found and explained.",
};
const icons = { knowledge: BookOpen, build: CodeXml, act: Wallet, security: ShieldCheck };
const examples = {
  knowledge: ["governance-arbitrum-block-clock", "How long does a block-based vote last on Arbitrum One?"],
  build: ["token-governor", "Put a treasury under token holder control."],
  act: ["governance-tokens-to-safe", "Move governance tokens to a Safe and preserve delegation."],
  security: ["audit-balancer-v3-vault", "Audit the Balancer V3 Vault and explain the findings."],
};

const philosophy = "We test how models understand and operate on Ethereum in the harnesses builders use. Agents work with real codebases, running apps and live chain state. Every task, check and trajectory is open to inspect. Run the same tasks locally or bring your own.";
const agent = "Each model runs on all four pillars in the harness its users work with, at real-user defaults. We fix only headless integration bugs. The board shows harness and effort, so you can compare the same model in different harnesses side by side.";
const skills = "The same models and harnesses equipped with Ethereum skills, measuring how much domain context lifts performance on real Ethereum work.";
const baseline = "Knowledge also runs each question in Model only (no harness, no tools, no internet). The board shows the change from that baseline in percentage points (+pp).";

function LocalGuide({ bottom = false }: { bottom?: boolean }) {
  return <div className={bottom ? "hw-guide hw-bottom" : "hw-guide"}>
    <p>Give your agent <a href={runGuideUrl} target="_blank" rel="noreferrer">this guide</a> to run ETH Evals locally on your own models or tasks.</p>
    <div className="how-add-actions"><CopyPromptButton />
      {bottom && <a className="button" href={`${repo}/blob/main/docs/add-a-task.md`} target="_blank" rel="noreferrer">Add a task →</a>}
    </div>
  </div>;
}

function Hero({ jumps = false }: { jumps?: boolean }) {
  return <header className="how-hero">
    <h1>How ETH Evals tests models on Ethereum</h1>
    <p className="lead">{philosophy}</p>
    {jumps ? <nav className="hw-jumps" aria-label="On this page">
      <a href="#hw-pillars">Pillars</a><a href="#hw-scoring">Worked scoring</a>
      <a href="#hw-run">Inside a trial</a><a href="#hw-eval">Under the hood</a>
    </nav> : <LocalGuide />}
  </header>;
}

function PillarStrip() {
  return <section className="how-section" id="hw-pillars">
    <h2>Four pillars</h2>
    <ol className="pillars-grid">{pillars.map((key) => {
      const Icon = icons[key];
      return <li key={key} className={pillarClass(key)}><h3><Icon size={17} />{names[key]}</h3><p>{scope[key]}</p></li>;
    })}</ol>
    <p className="how-intro">{baseline}</p>
    <div className="how-modes"><h3>How models run</h3>
      <div className="modes-grid">
        <article><h3>Agent <span className="eyebrow">All four pillars</span></h3><p>{agent}</p></article>
        <article><h3>Agent + Skills <span className="eyebrow">Coming soon</span></h3><p>{skills}</p></article>
      </div>
    </div>
  </section>;
}

function Definitions({ tasks = false }: { tasks?: boolean }) {
  return <>
    <dl className="hw-definitions">{pillars.map((key) => {
      const [slug, example] = examples[key];
      return <div key={key} className={pillarClass(key)}>
        <dt>{names[key]}</dt><dd>{scope[key]} {key === "knowledge" && baseline}</dd>
        {tasks && <dd><a href={`${repo}/tree/main/tasks/${slug}`}>{example} ↗</a></dd>}
      </div>;
    })}</dl>
    <div className="hw-setups"><h3>How models run</h3>
      <p><b>Agent.</b> {agent}</p><p><b>Agent + Skills (coming soon).</b> {skills}</p></div>
  </>;
}

function Trial({ editorial = false }: { editorial?: boolean }) {
  return <section id="hw-run" className="how-section">
    <div className="how-head"><h2>{editorial ? "Inside a trial & fairness" : "Inside a trial"}</h2>
      <p>A trial runs one task once. Follow an agent sending tokens to a recipient, from the first instruction to the published trajectory.</p></div>
    <figure className="diagram-figure"><RunDiagram /></figure>
    <div className="rules"><h3>What keeps trials fair?</h3><ul>
      <li>The agent never sees the tests or judging criteria while it works.</li>
      <li>An RPC filter blocks shortcuts like setting balances by hand.</li>
      <li>The verifier checks the work after the agent stops.</li>
      <li>New instructions or environments require a new trial. New checks can reuse saved work.</li>
    </ul></div>
  </section>;
}

const files = [
  ["task.toml", "settings, pillar, topic and stack"],
  ["instruction.md", "the request the agent receives"],
  ["environment/", "starting files, tools and optional sidecars"],
  ["tests/", "verifier, checks and judge criteria"],
  ["solution/", "a working answer that passes every check"],
];

function UnderHood({ editorial = false }: { editorial?: boolean }) {
  return <section className="how-section" id={editorial ? "hw-add" : "hw-hood"}>
    <h2>{editorial ? "Open tasks & running locally" : "Inside a task"}</h2>
    <div className="eval-tree" role="group" aria-label="Task folder contents"><div className="eval-tree-root">tasks/&lt;slug&gt;/</div>
      <ul>{files.map(([file, note]) => <li key={file}>
        <span className="eval-tree-file"><span className="eval-tree-branch" aria-hidden="true" />{file}</span>
        <span className="eval-tree-comment"># {note}</span>
      </li>)}</ul>
    </div>
    <div className="how-head"><h3>From pull request to board</h3>
      <p>Free checks confirm the solution passes and untouched work fails. After merge, CI runs new trials and opens a results pull request.</p></div>
    <figure className="diagram-figure"><PipelineDiagram /></figure>
  </section>;
}

function Editorial() {
  return <>
    <header className="how-hero"><h1>How ETH Evals works</h1></header>
    <section className="how-section"><h2>Philosophy</h2><p>{philosophy}</p></section>
    <section className="how-section" id="hw-pillars"><h2>Four pillars &amp; setups</h2><Definitions /></section>
    <section className="how-section" id="hw-scoring"><h2>How scoring works</h2><EditorialScoring /></section>
    <Trial editorial /><UnderHood editorial />
  </>;
}

export function HowItWorksPrototype() {
  const variant = prototypeVariant(useQuery().get("variant"));
  return <TooltipProvider delayDuration={150}>
    <main className={`page how-page hw-proto hw-${variant}`} id="main">
      {variant === "A" && <><Hero /><DiagramScoring /><PillarStrip /><Trial /><UnderHood /></>}
      {variant === "B" && <><Hero jumps /><WorkedScoring /><PillarStrip /><Trial />
        <details className="hw-details" id="hw-eval">
          <summary>Under the hood: task folder &amp; CI pipeline</summary><UnderHood />
        </details></>}
      {variant === "C" && <><Hero /><Simulator />
        <section className="how-section" id="hw-pillars"><h2>Four pillars in practice</h2><Definitions tasks /></section>
        <Trial /><UnderHood /></>}
      {variant === "D" && <Editorial />}
      <LocalGuide bottom />
    </main>
    <PrototypeSwitcher active={variant} />
  </TooltipProvider>;
}
