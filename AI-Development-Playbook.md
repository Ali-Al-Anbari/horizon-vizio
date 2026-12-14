# AI Development Playbook

**Purpose:** Better websites and applications with Claude Code, Codex and Gemini, without wasting tokens or installing unnecessary tools.

## 1. The recommended setup

Use one shared project instruction file, one design skill, and Playwright. Add other tools only when a real problem requires them.

| Rank | Tool or technique | What it does | Recommendation |
|---:|---|---|---|
| 1 | [AGENTS.md](https://agents.md/) + shared instructions | Gives coding agents the same project rules and commands. | Use everywhere |
| 2 | [Playwright CLI](https://github.com/microsoft/playwright-cli) | Lets agents open, screenshot and test their websites. | Install first |
| 3 | [Impeccable](https://github.com/pbakaus/impeccable) | Design rules and UI refinement: typography, spacing, motion and polish. | Try as a UI skill |
| 4 | [Frontend Design](https://github.com/anthropics/skills/tree/main/skills/frontend-design) | Lightweight creative direction to avoid generic AI layouts. | Best simple starting skill |
| 5 | [Taste Skill](https://github.com/Leonxlnx/taste-skill) | Pushes agents toward more distinctive visual design. | Compare with other UI skills |
| 6 | [UI-UX-PRO-MAX](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) | Provides structured design-system, color, font and accessibility guidance. | Alternative UI skill |
| 7 | [Context7](https://github.com/upstash/context7) | Retrieves current framework/library documentation. | Use when APIs are unfamiliar |
| 8 | [Ponytail](https://github.com/DietrichGebert/ponytail) | Discourages overengineering and unnecessary code. | Use for logic and refactoring |
| 9 | [Agent Skills](https://agentskills.io/) | Reusable instructions loaded when needed. | Use selectively; avoid giant packs |
| 10 | Usage/context monitoring | Shows how much context or subscription allowance remains. | Prefer native indicators |
| 11 | [Obsidian](https://obsidian.md/) | Personal knowledge library shared across projects. | Useful later |
| 12 | Native agent memory | Remembers preferences and past work within an agent. | Convenience, not source of truth |
| 13 | [Figma MCP](https://developers.figma.com/docs/figma-mcp-server/) | Gives agents access to existing Figma designs. | Only if using Figma |
| 14 | [Humanizer](https://github.com/blader/humanizer) | Polishes robotic marketing copy and client messages. | Optional |
| 15 | Multi-agent research | Divides a large research task among several agents. | Large research tasks only |
| 16 | [CodeGraph](https://github.com/colbymchenry/codegraph) | Maps code relationships for easier navigation. | Consider for large repos |
| 17 | [Graphify](https://github.com/Graphify-Labs/graphify) | Maps relationships between code and documentation. | Skip initially |
| 18 | [Browser-Use](https://github.com/browser-use/browser-use) | Automates tasks on external websites. | Not needed for UI testing |
| 19 | Master-prompt button / custom cache UI | Expands prompts and displays estimated cache status. | Skip custom mods initially |
| 20 | OmniRoute / token-compression wrappers | Routes requests across providers or compresses context. | Avoid for now |

Ranking is my practical judgment for your workflow, not a measured benchmark. The design skills are alternatives: their relative quality needs a controlled test. Links are reference starting points from our discussion and earlier report, not a fresh repository security audit.

## 2. What gets in each other's way

| Combination | Rule |
|---|---|
| Impeccable, Taste, Frontend Design, UI-UX-PRO-MAX | Choose one primary design skill. Use another for a separate review if helpful, not four competing instruction sets. |
| Ponytail + creative design | Keep code simple, but don't let minimalism remove intentional visual details, accessibility or validation. |
| Playwright CLI + MCP + Browser-Use | Start with CLI. Use another browser tool only for a distinct requirement. |
| CodeGraph + Graphify | Both help navigate context. Don't index the same small project twice. |
| Obsidian + repo docs + native memory | Project rules live in the repo; cross-project lessons in Obsidian; native memory is optional convenience. |
| Agent skill packs + project rules | Enable only relevant skills. Project requirements take priority. |
| Parallel agents | Separate research topics and code ownership; don't let multiple agents edit the same files simultaneously. |
| OmniRoute + consumer subscriptions | Avoid unofficial routing until security, privacy and provider terms have been verified. |

These are mainly overlaps or instruction tensions, not proven technical incompatibilities.

## 3. One shared project memory

```text
project/
  AGENTS.md          # Short, authoritative project rules
  CLAUDE.md          # Import AGENTS.md where supported
  GEMINI.md          # Reference shared rules where supported
  docs/
    SPEC.md          # What we're building
    HANDOFF.md       # What is done, next step, known blockers
    DECISIONS.md     # Important decisions, when needed
```

For Claude Code, the earlier report recommends `@AGENTS.md` in `CLAUDE.md`; verify import support for your installed version. Keep instructions short and avoid copying entire documents into every prompt. Ask agents to read only the relevant files. Keep project docs and code in Git; no secrets, force-pushes or AI attribution in commits. Follow project-specific permissions for commits, pushes and deployments.

### Where Obsidian fits

Obsidian is a visual editor for ordinary Markdown notes. It is not an AI model or automatic token saver. Use one private vault for client notes, proposals, reusable code patterns, AI workflows and lessons from past bugs. Claude and Codex can read selected notes directly if granted access. Git can synchronize notes across your Mac and Windows machines; avoid storing credentials or unnecessary client personal data. Keep project-specific rules in the actual project repository, not duplicated in the vault. No Obsidian MCP or vector database needed initially.

## 4. How the models work together

| Stage | Recommended tool |
|---|---|
| Research, video extraction, messy requirements | Gemini free tier where available; verify findings with sources |
| Design direction and first UI implementation | Claude Code or Codex Astra with one design skill |
| Backend, debugging, review and routine fixes | Codex or Claude Code, whichever performs better for the task |
| Browser verification | Playwright + the coding agent |
| Second opinion | Other coding model, only for meaningful review |

For design, compare Claude and Astra on identical briefs if needed. Don't assume one always wins, or that current promotional usage limits will remain permanent. Prefer cheaper models for simple tasks; reserve premium reasoning for genuinely difficult work.

### Save tokens without sacrificing quality

- Keep prompts specific: objective, constraints, acceptance criteria and relevant files. A longer prompt isn't automatically better.
- Use native usage indicators where available. Context size and subscription quota are different things. Cache timing varies by product; don't send unnecessary messages just to keep a cache warm.
- Use one agent per ordinary task. For big independent research topics, a lead agent can delegate to 2–3 workers with clear objectives, output formats, allowed tools and explicit boundaries. Workers save concise findings to files; lead checks citations and combines them.
- Write a short handoff at milestones and start a fresh session when old context becomes noisy. Use Context7 only for relevant documentation, not every task.
- Test locally with repeatable scripts, review small diffs and commit verified work. Don't install tools solely because a video claims huge savings.

## 5. Make websites look professionally designed

Start with real visual references, brand assets and a consistent design system. Specify layout, typography, colors, spacing, hierarchy and desired mood before writing code. Review screenshots and refine rather than asking an agent to make everything fancy.

### UI polish checklist

- Align related content to a consistent grid; avoid random edges and excessive dividers.
- Use intentional typography and readable small text; keep gray/color shades cohesive and shadows appropriately tinted.
- Keep buttons readable on small screens, focus rings visible, and status messages understandable without relying on color alone.
- Prevent horizontal overflow; choose suitable mobile viewport units (`svh` where stable height is wanted).
- Use eased gradients and motion, grouped fades for overlapping elements, and highlights that don't shift layout.
- Add page metadata and social preview images. Consider slashed-zero fonts for codes and hanging punctuation for editorial layouts where useful.
- Target smooth animations (ideally display refresh rate where practical), provide reduced-motion support, and verify mobile performance.

### Animation vocabulary (ask for these by name)

| Use | Examples |
|---|---|
| Good for landing pages | Scroll reveal, text reveal, sticky navigation, hover feedback, arrow movement, subtle card tilt |
| Useful in interactive apps | Number pop-in, text/icon swaps, success checks, checkbox stroke, error shake, skeleton reveal, toast transitions, dropdown morph, input-clear dissolve |
| Decorative, use sparingly | Magnetic buttons, cursor spotlight, custom cursor, card stack/ avatar hover, confetti, like particles, gooey plus reveal, shimmer/edge glow |
| Navigation when useful | Dropdown menus, smooth scrolling, back-to-top button |

Do not combine every effect. Motion should reinforce a specific interaction, not distract from the content.

## 6. EPUX: immediate action plan

**Goal:** Impress the client with a single-page, responsive UI preview of the proposed $4,000 project. No real backend, checkout, data collection, payments, Printify or giveaway logic yet.

1. Create a separate prototype folder/repo. Write a short `AGENTS.md` with project scope, brand direction and Squarespace constraints.
2. Choose **Frontend Design** as the lightweight starting skill (or test Impeccable instead). Use client-provided logos/mockups and genuine design references; clearly label placeholder assets.
3. Have Claude Code or Astra propose a brief design direction and then implement the page using HTML, CSS and minimal JavaScript. Avoid unnecessary frameworks and complex effects that won't translate to Squarespace.
4. Build a three-slide hero: **Break the Meta**, **Fuel the Hunt**, and **Merchandise Bundles**. Add featured clothing, project/community preview and contact/footer. Polls or fundraising elements may be static, clearly labeled mockups; avoid fake metrics and unapproved prize promises.
5. Use Playwright to inspect at desktop (~1440px) and mobile (~390px), check navigation/carousel, keyboard access, console errors and overflow. Fix issues and recheck.
6. Show the client a private preview after approval; no public production launch or real transactions before agreement. Do not build the full $4,000 platform as unpaid speculative work.

**Enable now:** shared instructions, one design skill, Playwright. Humanizer optional for final copy. **Defer:** Ponytail, Context7, Figma MCP, Obsidian, code graphs and multi-agent swarms unless a specific need arises.

## 7. Production safety (later, not the preview)

The compliance TikTok raised real categories of risk, but its exact fines and blanket legal claims are unverified and jurisdiction-dependent. Do not treat it as legal advice.

For production: use accurate privacy notices, disclose relevant data sharing/AI use as required, protect storage and secrets, honor deletion promises, avoid fake testimonials, and make billing/cancellation clear. If building a chatbot, assess appropriate safety requirements. For EPUX specifically, free public voting and giveaway entries must be separated from payments under the proposed approach; obtain legal review and payment/platform clearance before activating promotions. Client pays agreed operational costs. Verify actual integrations before claiming completion.

## 8. Evidence and limitations

Sources: the uploaded Gemini-generated `analysis.md` (nine video analyses), the earlier Gemini research report, and our conversation about Claude/Codex, design skills and EPUX. The video analyses are secondary summaries, not independently watched footage. Two of eleven links were not analyzed: `ZPF86n1Tj` (photo slideshow) and `ZPF86Vpyc` (HTTP 403).

- The first video's Impeccable attribution/install command is inconsistent with the previously identified `pbakaus/impeccable` project; do not run the copied command blindly.
- The promised Damir Sokolovsky “unslop” skill was not identified as a released, verified repository in the supplied material. Apply its general design principles, not an unverified installation.
- The exact 24-skill engineering pack and custom Claude UI mod were not reliably identified. Native skills and usage indicators are sufficient starting points.
- The video claims of 50%+ token reduction, billions of free tokens, 90% research improvement/time savings, universal safety, and fixed cache duration are not established by the supplied demonstrations. Earlier report benchmark and security claims were not independently re-verified for this summary.
- No tools have been installed or tested as part of this playbook. Before adding third-party skills, review their instructions, scripts, permissions and dependencies. Test one at a time on a non-sensitive project.
