# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Individual builder and power user operating a local multi-agent coding setup (Orca on a Windows workstation `TUF01` + local LLMs + an Ubuntu server `intel-server-LZ`), accessing the app primarily from an iPad over Tailscale (both daytime rooms and evening sofa use) as well as desktop browsers.

## Product Purpose

`todoo` is a zero-friction autonomous memo app: the user writes a rough product idea or improvement note in memo form, and never has to micromanage repositories, technical stacks, or prompts. Behind the scenes, a local LLM automatically detects the memo, matches it semantically against existing Orca projects (or creates a new folder and private GitHub repository), writes a non-technical product specification, hands execution to Orca, runs automated tests and runtime probes, and loops spec-based improvement feedback until completion.

The human's only jobs after writing an idea are:
1. Glancing at the status right next to each memo line.
2. Tapping a `?` indicator whenever Orca has a question, then choosing an option or replying briefly.

## Positioning

Unlike developer dashboards or Kanban boards that demand project selection, branch setup, and prompt engineering, `todoo` stays as light as a plain checklist memo while orchestrating real repositories, Orca coding agents, automated tests, and spec-driven feedback loops invisibly behind each line.

## Operating Context

- Accessed over Tailscale (`http://100.111.213.86:3770/`) primarily on iPad Safari / Add-to-Home-Screen PWA (both light and dark ambient environments) and desktop browsers.
- Existing Orca projects on `TUF01` (`tello-custom`, `macui`, `lecture-pipeline`, `ninfer-v100xN`, `ToDoDone`, etc.) run alongside new memos; active or questioning (`?`) Orca sessions surface naturally without crowding the memo list.
- Local LLM handles specification authoring, semantic project detection, question/choice extraction, and spec-based test evaluation using plain product behavior language rather than technical instructions.

## Capabilities and Constraints

- Memo-first single-canvas flow: write an idea line and press Enter; auto-detection triggers after a short debounce without requiring a separate "submit/dispatch" ceremony.
- Inline status beside every idea: waiting/auto-detecting, specifying, building, testing, questioning (`?` badge), needs review, or done.
- Tapping `?` opens a focused question sheet with tap-to-select choices (extracted from the agent's question) plus an optional short text reply.
- Deep details (full SPEC.md, test command outputs, iteration feedback timeline, Orca transcript, settings) stay one tap away in a clean slide-over sheet rather than cluttering the memo canvas.
- Supports both system-linked and one-tap light/dark mode toggle.
- Preserves all backend capabilities: SQLite persistence, WebSocket live updates, TUF01 Runner bridge, local LLM configuration drawer, GitHub private repo creation, and Orca CLI integration.

## Brand Commitments

- Product name: `todoo` (lowercase).
- Tone: calm, plain Japanese UI copy; no hype, no technical jargon pushed onto the user.

## Product Principles

1. **Memo first, machinery invisible**: Every idea reads like a crisp memo line; orchestration happens quietly behind the line.
2. **Human acts only on `?`**: After writing an idea, the user only taps `?` to pick an option or reply briefly.
3. **Glanceable status beside the idea**: On an iPad across the room or on a sofa, the state of every idea (running, `?` waiting for answer, done) is legible in under a second.
4. **Automatic project continuity**: Writing about an existing project's domain automatically attaches to that project without forcing manual project picking.
5. **Respect both light and dark rooms**: Both light and dark appearances are first-class citizens, not an inverted afterthought.

## Accessibility & Inclusion

- iPad touch-first ergonomics: minimum 44x44px hit targets for every interactive row control, `?` badge, option button, and mode toggle.
- WCAG AA contrast (>=4.5:1 body text) in both light and dark themes.
