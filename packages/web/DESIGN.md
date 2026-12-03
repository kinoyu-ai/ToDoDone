---
world: apple-liquid-glass-native
mode: operate
---

# Design System — todoo (`Apple Liquid Glass`)

## Visual World

Built strictly on **Apple Human Interface Guidelines (iOS 26 / iPadOS 26 / macOS Tahoe Liquid Glass)** for a calm, high-trust Operate-mode memo and agent workspace, with **Quizlet Learn Mode spatial layout** used solely for the choice/question resolution flow (visually 100% native Apple).

### Core Principles

1. **Strict Layer Separation (No Glass-on-Glass):**
   - **Content Layer:** Calm Apple Inset Grouped surfaces (`#FFFFFF` light / `#1C1C1E` dark) resting on Apple `systemGroupedBackground` (`#F2F2F7` light / `#000000` dark) so memo prose and conversation transcripts remain effortlessly legible.
   - **Control Layer (Liquid Glass):** Floating top navigation chrome, floating capsule tab/filter bar with sliding Liquid Lens indicator, floating compose trigger, and docked reply capsules use optical Liquid Glass (translucent blur + saturation boost + directional specular highlight rim + soft ambient depth).
2. **Apple Semantic Palette (No Slop, No Hazard Yellow):**
   - **System Blue (`#007AFF` / `#0A84FF`):** Primary interactive accent, active selection, progress indicators, live autonomous work.
   - **System Orange (`#FF9500` / `#FF9F0A`):** Calm attention signal for pending `?` questions and approvals.
   - **System Green (`#34C759` / `#30D158`):** Verified completion, passing tests, active switches.
   - **System Red (`#FF3B30` / `#FF453A`):** Destructive actions, errors, detected bugs.
3. **Pure Apple Typography:**
   - Native SF Pro & Japanese system sans stack (`-apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Hiragino Sans", sans-serif` on Web; Dynamic Type on SwiftUI).
   - Monospace reserved exclusively for shell commands, file paths, and URLs—never for status badges.
   - Natural Japanese labels with `tabular-nums`, zero uppercase tracked kickers or badge clutter.
4. **Quizlet Layout × Apple Visuals (Selection Flow):**
   - **Top Progress Rail:** Thin Apple Blue capsule progress bar + tabular counter (`1 / N`) + circular glass step controls when multiple questions/choices are queued.
   - **Upper Prompt Stage:** Spacious Apple grouped surface displaying project context, clear headline, and concise body without competing badges.
   - **Lower 2×2 Numbered Choice Grid:** Symmetrical numbered tiles (`1`, `2`, `3`, `4`) with subtle circular index badges, keyboard `1`–`4` shortcuts on Web/iPad, and native Apple Blue selection tint.
   - **Bottom Utility Row:** Floating Liquid Glass capsule for custom reply alongside quiet secondary actions.
5. **Accessibility & First-Class Light / Dark Modes:**
   - Both Light and Dark themes are first-class citizens with WCAG AA contrast.
   - Automatic solid fallback for `prefers-reduced-transparency` / `accessibilityReduceTransparency`, and reduced motion support throughout.
   - Minimum `44×44px` hit targets for every interactive control across iPhone, iPad, and desktop.
