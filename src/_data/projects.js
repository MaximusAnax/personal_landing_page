// Selected work, in display order. Keep every claim checkable against the linked code.
// Each project shows one depiction on its home page card: `image` (a real photo: { src, alt })
// or `art` (the name of a line drawing in src/_includes/art/<name>.svg). With neither, the card shows its number only.
const gh = (repo) => `https://github.com/MaximusAnax/${repo}`;

module.exports = [
  {
    id: "cua",
    art: "cua",
    title: "Computer-use agents",
    kind: "Research · Carnegie Mellon Machine Learning Dept.",
    years: "2026 –",
    status: "Ongoing · with Prof. Matt Gormley",
    tagline: "Why agents that drive a desktop fail, and how to build ones that run on small models.",
    summary:
      "This research has two connected threads. The first diagnoses failure: I run agents on OSWorld, log every trajectory, and attribute each failure to a cause. The second is an agent framework for small vision-language models that act from screen pixels alone, with no dependence on a frontier model.",
    points: [
      "Failure judge: trace logging, rule-based detectors and a VLM judge locate where each run went wrong (grounding, planning or navigation), so failure modes can be measured instead of guessed.",
      "Evaluation harness: an OSWorld-style task runner with trajectory logs, failure-mode tagging and reproducible benchmark runs.",
      "Small-VLM agent: modular perception, planning, action selection and recovery, with observation filtering and structured error recovery so it fits models that can run on a device.",
    ],
    stack: ["Python", "VLMs", "OSWorld", "LLM-as-judge"],
    links: [],
    note: "Lab code is private, happy to walk through it",
  },
  {
    id: "traceback",
    art: "traceback",
    title: "TraceBack",
    kind: "Autonomous maintenance",
    years: "2026",
    status: "2nd place · Felicis Hackathon",
    tagline: "Production errors in, reviewable pull requests out.",
    summary:
      "TraceBack takes incidents from Sentry and GitHub and routes each one through three agents: Maestro plans, Surgeon edits, and Verifier gates. Before a PR opens, each run records its reproduction attempts, reasoning, rule audit and cost for a human to review.",
    points: [
      "Fastify and BullMQ/Redis pipeline on the Cursor SDK, with every handoff between agents validated by Zod schemas.",
      "Built evidence-first: the gate decides on review artifacts, not blind auto-merge. Next step: run the reproduction test in a sandbox so the gate proves the fix, not just records it.",
      "The hackathon prototype (a Claude tool-use loop, a rule-based patch auditor, and a human approval dashboard) placed 2nd of 50+ teams at the Felicis Hackathon.",
    ],
    stack: ["TypeScript", "Fastify", "BullMQ", "Redis", "Zod", "Cursor SDK"],
    links: [
      { label: "Code", href: gh("traceback-ai") },
      { label: "Hackathon demo", href: gh("traceback_ai_hackathon_demo") },
    ],
  },
  {
    id: "terrabot",
    image: {
      src: "/assets/img/work/terrabot.jpg",
      alt: "Radish and lettuce seedlings under the TerraBot's LED panel on day 14 of the grow",
    },
    title: "TerraBot greenhouse agent",
    kind: "Autonomous agents · Carnegie Mellon 15-482",
    years: "2026",
    status: "14 days hands-off",
    tagline: "Keeping real plants alive with no human in the loop.",
    summary:
      "A team-built agent for the TerraBot, a Raspberry Pi greenhouse with paired sensors, LEDs, fans, a pump and a camera. For Grow Period A it kept radish and lettuce alive on its own for two weeks.",
    points: [
      "Ran 14.15 days unattended, with the agent logging 99.6% of the time. Humidity stayed within limits 99.7% of the time and soil moisture 89.5%.",
      "Behaviors are finite-state machines on ROS 2. The same code runs in a simulator at up to 100× speed and on the robot, with tests that start from scripted baseline states.",
      "Spotted a stuck humidity sensor in the logs and switched the agent to the healthy one. Fan false alarms fell from 11.7 minutes in the first 16 hours to 0.9 minutes over the next 13.5 days.",
      "My part: the test suite, the logging monitor, the deployment and alerting tooling, and the fixes shipped mid-grow.",
    ],
    stack: ["Python", "ROS 2", "FSMs", "Raspberry Pi"],
    links: [{ label: "Design write-up", href: gh("terrabot-agent") }],
    note: "Course code stays private per course policy",
  },
  {
    id: "orbit",
    art: "orbit",
    title: "Orbit",
    kind: "Agent memory",
    years: "2026",
    status: "v2 in progress",
    tagline: "Relationship memory, built three times, each time closer to the agent.",
    summary:
      "Orbit remembers what the people in your life told you, so you can follow up like you were paying attention. I've rebuilt it three times. Each version moves more of the work from app code into a model that is constrained, evaluated and auditable.",
    versions: [
      {
        tag: "v0",
        name: "Web app",
        text: "Next.js and Supabase with pgvector semantic search. OpenAI extracts people, facts and follow-ups from notes.",
        links: [
          { label: "Live demo", href: "https://orbit-six-blond.vercel.app" },
          { label: "Code", href: gh("orbit-web") },
        ],
      },
      {
        tag: "v1",
        name: "Local-first iOS",
        text: "Swift packages over a bitemporal SQLite ledger, on-device Whisper, and versioned extraction prompts gated by an eval harness.",
        links: [{ label: "Code", href: gh("orbit") }],
      },
      {
        tag: "v2",
        name: "Agent-native",
        text: "No app at all: plain-text memory operated by Claude skills (capture, brief, connect, gardening), with ratchet CI and an eval suite.",
        links: [],
        note: "Private while it holds real data",
      },
    ],
    stack: ["Swift", "SQLite", "Whisper", "Next.js", "Supabase", "pgvector", "Claude"],
  },
  {
    id: "hirevault",
    art: "hirevault",
    title: "HireVault",
    kind: "Full-stack product",
    years: "2026",
    status: "Working MVP",
    tagline: "A command center for the job search.",
    summary:
      "A Turborepo monorepo: a Next.js 15 web app, a Chrome MV3 extension that captures postings, LaTeX resume templates for tailoring, and Supabase underneath.",
    points: [],
    stack: ["Next.js 15", "Turborepo", "Chrome MV3", "Supabase", "LaTeX"],
    links: [{ label: "Code", href: gh("hire-vault") }],
  },
  {
    id: "contract-clarity",
    art: "contract-clarity",
    title: "Contract Clarity",
    kind: "LLM product",
    years: "2026",
    status: "4-day MVP",
    tagline: "Upload a contract. Get the summary, the red flags, and the jargon in plain English.",
    summary:
      "Built on Next.js and Claude. It turns a contract into a structured analysis and exports a PDF report.",
    points: [],
    stack: ["Next.js", "TypeScript", "Claude"],
    links: [{ label: "Code", href: gh("contract-clarity") }],
  },
  {
    id: "portfolio-optimizer",
    art: "portfolio-optimizer",
    title: "Regime-switching portfolio optimizer",
    kind: "Quant",
    years: "2024 –",
    status: "Personal project",
    tagline: "Allocate differently when the market changes regime.",
    summary:
      "A two-state Hidden Markov Model labels markets as calm or crisis, then blends a max-Sharpe portfolio and a minimum-volatility portfolio according to the regime probability. It is checked with a walk-forward backtest against SPY.",
    points: [
      "From 2017 to 2026 on six assets, it matched SPY's Sharpe ratio (0.54 vs 0.53) with a 23% maximum drawdown against SPY's 36%.",
    ],
    stack: ["Python", "HMM", "MPT", "Backtesting"],
    links: [{ label: "Code", href: gh("portfolio_optimizer") }],
  },
];
