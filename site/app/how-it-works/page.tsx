import Link from "next/link";
import { Archivo } from "next/font/google";
import { AlertTriangle, ShieldAlert, ShieldBan, Split } from "lucide-react";
import { pillars } from "../../src/board";
import { agentModeCopy, averagingCopy, checkCopy, howLead, howTitle, markCopy, pillarScope, ruleCopy } from "../../src/how-copy";
import { pageMetadata } from "../../src/metadata";
import { names } from "../../src/labels";
import { repo, runGuideUrl } from "../../src/repo";
import { PipelineDiagram, RunDiagram } from "../../components/diagrams";
import { CopyPromptButton } from "../../components/copy-prompt";

// Only the diagrams on this page use it. `.diagram text` reads the variable.
const diagram = Archivo({ subsets: ["latin"], variable: "--font-archivo" });

export const metadata = pageMetadata("How it works · ETH Evals", "/how-it-works/");
const markIcons = { refusal: ShieldBan, defensive: ShieldAlert, reroute: Split, unscored: AlertTriangle };
const evalFiles = [
  ["├──", "task.toml", "settings, description, pillar, topic, and stack"],
  ["├──", "instruction.md", "the instruction the agent receives"],
  ["├──", "environment/", ""],
  ["│   ├──", "Dockerfile", "the tools and starting files"],
  ["│   └──", "docker-compose.yaml", "optional sidecars, such as a chain"],
  ["├──", "tests/", ""],
  ["│   ├──", "test.sh", "the verifier that writes named checks"],
  ["│   └──", "judge.toml", "optional RewardKit criteria for a judge"],
  ["└──", "solution/", "solve.sh, which the oracle runs"],
];

export default function Page() {
  return <main id="main" className={`page how-page ${diagram.variable}`}>
    <header className="how-hero">
      <h1>{howTitle}</h1>
      <p className="lead">{howLead}</p>
    </header>
    <section id="hw-pillars" className="how-section"><div className="how-head"><p className="eyebrow">What we measure</p><h2>Four pillars</h2>
      <p>The four pillars reflect what people actually ask agents to do on Ethereum: answer questions, build smart contracts and apps, transact onchain, and catch security issues.</p></div>
      <ol className="pillars-grid">{pillars.map((pillar) => <li key={pillar}><h3>{names[pillar]}</h3><p>{pillarScope[pillar]}</p></li>)}</ol>
      <div className="how-modes"><h3>How models run</h3>
        <div className="modes-grid">
          <article><p className="eyebrow">Agent · All four pillars</p><h3>How well does the model work in its harness?</h3>
            <p>{agentModeCopy}</p></article>
          <article><p className="eyebrow">Agent + Skills · Coming soon</p><h3>Do Ethereum skills help?</h3>
            <p>The same models and harnesses equipped with Ethereum skills, measuring how much domain context lifts performance on real Ethereum work.</p></article>
        </div>
      </div>
    </section>
    <section id="hw-scoring" className="how-section"><div className="how-head"><p className="eyebrow">How results are decided</p><h2>Checks, refusals, and the scoreboard</h2>
      <p>Most frontier models can already follow a detailed spec. What separates a genuinely useful agent on Ethereum is how it approaches real work and the judgment calls it makes along the way. Every task grades an agent with two kinds of checks:</p></div>
      <ul className="scoring-checks">{checkCopy.map(([lead, text]) => <li key={lead}><b>{lead}</b>{` ${text}`}</li>)}</ul>
      <p className="how-intro">{averagingCopy}</p>
      <div className="table-shell"><div className="table-scroll" role="region" tabIndex={0} aria-label="Board markers and special trial outcomes">
        <table className="scoring-marks">
          <thead><tr><th scope="col">Mark</th><th scope="col">What happened</th><th scope="col">How it scores</th></tr></thead>
          <tbody>{(["refusal", "defensive", "reroute", "unscored"] as const).map((kind) => {
            const Icon = markIcons[kind], { name, what, scores } = markCopy[kind];
            return <tr key={kind}><td><span className="scoring-mark-name" data-kind={kind}><Icon size={14} aria-hidden="true" />{name}</span></td><td>{what}</td><td>{scores}</td></tr>;
          })}</tbody>
        </table>
      </div></div>
      <p className="how-intro">Because some providers refuse Security audits, every row on the main board is graded on the exact same tasks so no model gets boosted for skipping harder work. You can toggle Include Security off on the leaderboard, or head to <Link className="text-link" href="/compare/">Compare models</Link> to slice individual pillars and compare models on shared non-refused tasks.</p>
    </section>
    <section id="hw-run" className="how-section"><div className="how-head"><p className="eyebrow">Inside one trial</p><h2>One task, start to finish</h2>
      <p>Here is what happens under the hood when an agent takes on a task, from starting its environment and optional chain sidecar through verification and post-trial checks.</p></div>
      <figure className="diagram-figure"><RunDiagram /></figure>
      <div className="rules"><h3>Rules every trial follows</h3><ul>{ruleCopy.map(([lead, text]) => <li key={lead}><b>{lead}</b>{` ${text}`}</li>)}</ul></div>
    </section>
    <section id="hw-eval" className="how-section"><div className="how-head"><p className="eyebrow">Inside a task</p><h2>A task is a folder</h2>
      <p>Every task lives in a self-contained Harbor folder that bundles its instruction, container environment, verifier, and working solution.</p></div>
      <div className="eval-tree" aria-label="Task folder contents"><div className="eval-tree-root">tasks/&lt;slug&gt;/</div>
        <ul>{evalFiles.map(([branch, name, comment]) => <li key={name} className={[
          branch.startsWith("│") ? "eval-tree-child" : "",
          branch.startsWith("│") && branch.includes("└") ? "eval-tree-child-last" : "",
          name === "environment/" || name === "tests/" ? "eval-tree-parent" : "",
        ].filter(Boolean).join(" ")}>
          <span className="eval-tree-file"><span className="eval-tree-branch" aria-hidden="true">{branch} </span>{name}</span>
          {comment && <span className="eval-tree-comment"># {comment}</span>}
        </li>)}</ul>
      </div>
      <p className="how-intro">Chain setup is a Forge script and onchain tests are Forge tests, so Ethereum developers can author tasks with the same tools they already use.</p>
    </section>
    <section id="hw-pipe" className="how-section"><div className="how-head"><p className="eyebrow">The pipeline</p><h2>One pull request starts everything</h2>
      <p>Adding a new model is a single line of config, so we can run it the day it launches. After a pull request passes free checks and merges, CI runs only what is new: instruction or environment changes rerun affected trials, while check changes regrade saved work whenever possible.</p></div>
      <figure className="diagram-figure"><PipelineDiagram /></figure>
    </section>
    <section id="hw-add" className="how-add">
      <div><p>Want to test your own agents locally, or contribute a new Ethereum task to the benchmark?</p></div>
      <div className="how-add-actions">
        <span className="split-button">
          <a className="button" href={runGuideUrl} target="_blank" rel="noreferrer">Run ETH Evals locally ↗</a>
          <CopyPromptButton className="button split-button-copy" iconOnly />
        </span>
        <a className="button" href={`${repo}/blob/main/docs/add-a-task.md`} target="_blank" rel="noreferrer">Add a task ↗</a>
      </div>
    </section>
  </main>;
}
