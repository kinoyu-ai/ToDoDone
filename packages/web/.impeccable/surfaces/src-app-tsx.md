---
version: 1
slug: "src-app-tsx"
primary_target: "src/App.tsx"
related_targets: []
---

# Surface Brief: todoo Main Memo Board (`packages/web/src/App.tsx`)

- **Scope:** Primary web application shell (iPad over Tailscale + desktop browser)
- **Visitor Mode:** Operate
- **Audience & Job:** Solo builder jotting down rough product ideas on an iPad, checking status at a glance beside each idea, and answering Orca questions via `?` with one tap.
- **Constraints:** Light & dark themes (system-linked + one-tap toggle), touch-first 44px targets, plain Japanese copy, zero manual project picking, no one-sided border bars, no gradients/glows.

## Direction contract

- **THESIS:** Replace the heavy two-pane developer dashboard with a single-canvas Live Gate Memo board where every rough idea is one crisp row, status sits cleanly beside it, and only rows needing human input (`?`) or newly finished (`DONE`) light up in signal yellow `#FFD400` or deep teal until noticed.
- **OWN-WORLD:** Matte board ground (`#E6E8EB` light / `#0B0D10` dark), crisp white or matte-slate rows (`#FFFFFF` / `#161A20`), ink `#0B0D10` / `#F4F5F7`, steel secondary `#525B66` / `#9CA5B0`, hairlines (`#D4D8DE` / `#28303B`), and signal yellow `#FFD400` with ink text strictly reserved for `?` question alerts and active choices. Body prose in Inter + Noto Sans JP; status codes, project identifiers, and iteration counts in tabular JetBrains Mono.
- **STORY:** The user opens `todoo` on iPad, types an idea and hits Enter without picking a project, sees auto-matched project codes and live status beside each memo line, taps any glowing `?` pill to expand structured tap-to-choose options directly beneath that row, and glances at `DONE` badges as work completes.
- **FIRST VIEWPORT:** Compact header (`todoo` wordmark, quiet runner dot, Auto toggle, theme toggle, Settings) above a centered 960px single-column board. Directly below sits a border-crisp 1-line memo composer (`Enter`), filter pills (`すべて / ? 質問 / 進行中 / Done`), and the live memo rows with status codes and `?` triggers aligned in a fixed right column; tapping a row opens a clean slide-over inspector only when deeper spec/test/chat inspection is wanted.
- **FORM:** `vernacular-ephemera-boarding-pass-and-gate-board` (Live Gate Memo, winning catalog challenger in operate mode), `seed:eaa65aeb052ede44`.
- **FINISH:** unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance.
