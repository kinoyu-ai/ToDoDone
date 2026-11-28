---
world: vernacular-ephemera-boarding-pass-and-gate-board
seed: seed:eaa65aeb052ede44
mode: operate
---

# Design System — todoo (`Live Gate Memo`)

## Visual World

Built on the **Live Gate Memo** direction (`vernacular-ephemera-boarding-pass-and-gate-board`), adapted strictly for an Operate-mode iPad & desktop memo workspace:

- **Matte neutral board ground** paired with crisp, unornamented memo rows.
- **Signal yellow (`#FFD400`) with ink text (`#0B0D10`)** is strictly reserved for human-actionable `?` questions and active alerts so a lit row is legible from across a room on an iPad.
- **Deep teal (`#0D7A5F` / `#34D399`)** marks completed `DONE` rows and gently highlights newly completed items until noticed.
- **Cobalt (`#1D4ED8` / `#60A5FA`)** marks live autonomous progress (`SPEC`, `BUILD`, `TEST`, `CHECK`).
- Both **Light** (daytime desk) and **Dark** (evening sofa) themes are first-class, driven by CSS custom properties under `[data-theme="light"]` and `[data-theme="dark"]`.

## Color Tokens

| Token | Light | Dark | Role |
|---|---|---|---|
| `--bg-ground` | `#E6E8EB` | `#0B0D10` | Board canvas ground |
| `--bg-surface` | `#FFFFFF` | `#14181F` | Memo rows, top bar, sheets |
| `--bg-subtle` | `#F3F4F6` | `#1B2029` | Controls, project tags, tool accordions |
| `--border` | `#D4D8DE` | `#262E3A` | Primary 1px hairline dividers |
| `--border-strong` | `#B4BCC7` | `#3A4454` | Emphasized controls |
| `--ink` | `#0B0D10` | `#F4F5F7` | Primary text and memo prose |
| `--ink-2` | `#4B5563` | `#A3ACB9` | Secondary descriptions |
| `--ink-3` | `#6B7280` | `#768191` | Muted timestamps and labels |
| `--alert` | `#FFD400` | `#FFD400` | `?` question badge & alert buttons |
| `--alert-ink` | `#0B0D10` | `#0B0D10` | Text on `--alert` (13.8:1 contrast) |
| `--alert-row` | `#FFFBEB` | `#1F1B0D` | Lit row tint for pending questions |
| `--alert-border` | `#D9A700` | `#C29900` | Full perimeter border for lit rows |
| `--live` | `#1D4ED8` | `#60A5FA` | Active autonomous execution |
| `--done` | `#0D7A5F` | `#34D399` | Verified completion (`DONE`) |
| `--danger` | `#B91C1C` | `#F87171` | Stop / error states |

## Typography

- **Interface & Japanese Memo Prose:** `Hanken Grotesk`, `Noto Sans JP`, system sans fallback.
- **Status Codes, Project Identifiers, Tabular Numbers:** `JetBrains Mono` with `font-variant-numeric: tabular-nums`.
- **Hierarchy:** Fixed rem/px scale (`20px` wordmark, `15.5–16px` memo prose, `12.5px` row metadata, `11.5–12.5px` mono status codes), weights `400`, `500`, `600`, `700`.

## Layout & Interaction Grammar

- **Single-Canvas Memo Board:** Centered `max-width: 960px` column on iPad and desktop. No permanent two-pane chrome.
- **Inline `?` Question Drawer:** Tapping `?` opens structured tap-to-choose option buttons (`min-height: 46px`, 44px+ iPad touch target) and a 1-line custom reply bar directly beneath the row.
- **On-Demand Slide-Over Inspector:** Deep artifacts (full `SPEC.md`, test command output, iteration history, full Orca transcript) open in a right slide-over sheet (`max-width: 660px`) only when tapped.
- **Quiet Motion:** `160–180ms` exponential ease-out for drawers and sheets; targeted `transition-colors` / `transition-[background-color,border-color]` only; subtle live dot opacity pulse reserved exclusively for active work.
