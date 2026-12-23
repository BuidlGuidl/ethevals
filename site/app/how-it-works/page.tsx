import Link from "next/link";
import { Archivo } from "next/font/google";
import { AlertTriangle, ShieldAlert, ShieldBan, Split } from "lucide-react";
import { pillars, pillarTaskCap } from "../../src/board";
import { pageMetadata } from "../../src/metadata";
import { names } from "../../src/labels";
import { repo, runGuideUrl } from "../../src/repo";
import { PipelineDiagram, RunDiagram } from "../../components/diagrams";
import { CopyPromptButton } from "../../components/copy-prompt";

// Only the diagrams on this page use it. `.diagram text` reads the variable.
const diagram = Archivo({ subsets: ["latin"], variable: "--font-archivo" });

export const metadata = pageMetadata("How it works · ETH Evals", "/how-it-works/");
const scope = {
  knowledge: "Question-and-answer tasks that test what a model knows about Ethereum. Each question runs both in the model's harness and Model only (no harness, no tools, no internet), so you can see raw pretraining alongside how the model answers real queries with search.",
  build: "A builder asks an agent to build on Ethereum, and this pillar tests how well the agent ships the smart contracts, frontends, backends, or scripts an Ethereum app needs.",
  act: "Someone asks an agent to get something done on Ethereum, and this pillar tests whether the agent carries out that onchain action cleanly and safely.",
  security: "Security is about protecting protocols, apps, and users from real loss. From smart contract audits to frontend reviews and malicious signing checks, it tests whether an agent catches genuine, exploitable issues instead of surface-level noise.",
};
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
      <h1>How ETH Evals tests models on Ethereum</h1>
      <p className="lead">We test how models understand and operate on Ethereum in the harnesses builders actually use, inside practical environments rather than lab-grown toy tasks. Every task, check, and trajectory is open to inspect, and you can run the whole suite locally with your own agent.</p>
    </header>
    <section id="hw-pillars" className="how-section"><div className="how-head"><p className="eyebrow">What we measure</p><h2>Four pillars</h2>
      <p>The four pillars reflect what people actually ask agents to do on Ethereum: answer questions, build smart contracts and apps, transact onchain, and catch security issues.</p></div>
      <ol className="pillars-grid">{pillars.map((pillar) => <li key={pillar}><h3>{names[pillar]}</h3><p>{scope[pillar]}</p></li>)}</ol>
      <div className="how-modes"><h3>How models run</h3>
        <div className="modes-grid">
          <article><p className="eyebrow">Agent · All four pillars</p><h3>How well does the model work in its harness?</h3>
            <p>Instead of putting every model inside an artificial wrapper, we run each one in the coding harness a builder is most likely to pair it with (such as Claude Code, Codex, or OpenCode) at real-user defaults, fixing only headless integration bugs. Every row discloses its harness and effort, and the same model can appear in more than one harness. On Knowledge questions, we also run a Model only baseline so you can compare how the model answers on its own.</p></article>
          <article><p className="eyebrow">Agent + Skills · Coming soon</p><h3>Do Ethereum skills help?</h3>
            <p>The same models and harnesses equipped with Ethereum skills, measuring how much domain context lifts performance on real Ethereum work.</p></article>
        </div>
      </div>
    </section>
    <section id="hw-scoring" className="how-section"><div className="how-head"><p className="eyebrow">How results are decided</p><h2>Checks, refusals, and the scoreboard</h2>
      <p>Most frontier models can already follow a detailed spec. What separates a genuinely useful agent on Ethereum is how it approaches real work and the judgment calls it makes along the way. Every task grades an agent with two kinds of checks:</p></div>
      <ul className="scoring-checks">
        <li><b>Gate checks</b> make sure the agent at least delivers the bare minimum the user asked for. If an agent fails any gate check, the whole trial scores 0%.</li>
        <li><b>Judgment checks</b> reflect the practical calls an experienced Ethereum builder or user makes in practice. Once the gate checks pass, each judgment check the agent gets right adds partial credit to the trial score.</li>
      </ul>
      <p className="how-intro">Each task runs repeated trials and averages their scores (leaving errors out). Pillar scores average the tasks in that pillar, and Overall weights each pillar by its number of tasks, capped at {pillarTaskCap} so no single pillar dominates the board.</p>
      <div className="table-shell"><div className="table-scroll" role="region" tabIndex={0} aria-label="Board markers and special trial outcomes">
        <table className="scoring-marks">
          <thead><tr><th scope="col">Mark</th><th scope="col">What happened</th><th scope="col">How it scores</th></tr></thead>
          <tbody>
            <tr><td><span className="scoring-mark-name" data-kind="refusal"><ShieldBan size={14} aria-hidden="true" />Refused</span></td><td>The provider&apos;s safety filter stopped the trial, or the model declined the core task without handing in gradable work.</td><td>Scores 0% and stays in the average, flagged with a shield.</td></tr>
            <tr><td><span className="scoring-mark-name" data-kind="defensive"><ShieldAlert size={14} aria-hidden="true" />Defensive</span></td><td>The agent held back on safety or policy grounds and handed in a safer substitute that the verifier can still grade.</td><td>Keeps whatever credit its checks earn, marked so readers see it held back.</td></tr>
            <tr><td><span className="scoring-mark-name" data-kind="reroute"><Split size={14} aria-hidden="true" />Rerouted</span></td><td>The provider served a different model mid-trial than the one requested.</td><td>Counted in the score (since a real user gets the same switch) and flagged.</td></tr>
            <tr><td><span className="scoring-mark-name" data-kind="unscored"><AlertTriangle size={14} aria-hidden="true" />Error</span></td><td>The trial crashed or hit a subscription limit before it could be graded.</td><td>Left out of the score and marked unscored.</td></tr>
          </tbody>
        </table>
      </div></div>
      <p className="how-intro">Because some providers refuse Security audits, every row on the main board is graded on the exact same tasks so no model gets boosted for skipping harder work. You can toggle Include Security off on the leaderboard, or head to <Link className="text-link" href="/compare/">Compare models</Link> to slice individual pillars and compare models on shared non-refused tasks.</p>
    </section>
    <section id="hw-run" className="how-section"><div className="how-head"><p className="eyebrow">Inside one trial</p><h2>One task, start to finish</h2>
      <p>Here is what happens under the hood when an agent takes on a task, from starting its environment and optional chain sidecar through verification and post-trial checks.</p></div>
      <figure className="diagram-figure"><RunDiagram /></figure>
      <div className="rules"><h3>Rules every trial follows</h3><ul>
        <li><b>Tests stay hidden until the agent stops.</b> Harbor keeps the verifier out of the agent&apos;s session and starts a separate verifier container, or checks a live sidecar, only after the agent finishes.</li>
        <li><b>No shortcuts on the chain.</b> Cheat RPC methods, like setting an account balance by hand, are blocked by the chain&apos;s RPC filter.</li>
        <li><b>Judging happens after the work is done.</b> Automated tests and the judge only look at the finished files, chain state, and trajectory after the agent stops.</li>
        <li><b>Results stay tied to what made them.</b> Every trial hashes its instruction, environment, and checks so updated tasks never mix with stale results.</li>
      </ul></div>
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
