import type {
  AutoOptionSelectionResult,
  AutoTestBugItem,
  AutoTestEvaluation,
  AutoTestJudgment,
  CommandShellKind,
  CriterionEvaluation,
  DistillableConversation,
  DistilledMemoryCategory,
  DistilledMemoryFact,
  ExtractedCommand,
  ExtractedQuestion,
  ExtractedQuestionOption,
  HumanActionKind,
  HumanActionPlan,
  HumanActionStep,
  ImprovementProposal,
  ImprovementProposalCategory,
  ImprovementProposalOption,
  ImprovementProposalSeverity,
  Mem0MemoryItem,
  OrcaOverview,
  ProjectTestabilityInfo,
  SpecDocument,
  SpecFeedback,
  TestReport,
  TriageAction,
  TriageDecision,
} from './types.js';

export function formatMem0ContextBlock(memories: Mem0MemoryItem[], maxItems = 6): string {
  if (!Array.isArray(memories) || memories.length === 0) return '';
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const item of memories) {
    const text = (item?.memory ?? '').trim();
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const proj =
      item.metadata && typeof item.metadata.project === 'string' && item.metadata.project.trim()
        ? `[${item.metadata.project.trim()}] `
        : '';
    unique.push(`- ${proj}${text.slice(0, 260)}`);
    if (unique.length >= maxItems) break;
  }
  if (unique.length === 0) return '';
  return [
    '## 過去の記憶 (Mem0 — ユーザーの好み・前提・過去のやり取り)',
    ...unique,
    '※ 上記の記憶と矛盾しないよう配慮しつつ、今回の最新メッセージ・依頼内容を最優先してください。出力する仕様・要望・回答本文には「Mem0」「自動選択」などの内部語句や参照元を書かないでください。',
  ].join('\n');
}

/**
 * Strip internal orchestration/autonomy meta-noise ("自動選択", "Mem0", "todoo が...",
 * "選定理由 (Mem0)", "【自動改善案】" etc.) before delivering a prompt or reply to Orca.
 * Metadata is shown separately on the Orca side (plugin panel / status bar / session UI).
 */
export function sanitizePromptForOrca(rawText: string | null | undefined): string {
  if (!rawText) return '';
  let text = String(rawText).replace(/\r\n/g, '\n');

  // Remove auto-selection parenthetical footers such as:
  // （todoo が Mem0 の記憶に基づいて選択肢「...」を自動選択しました: ...）
  text = text.replace(
    /\n*[（(]\s*(?:todoo|ToDoDone)\s*が[\s\S]*?自動選択しました[\s\S]*?[）)]\s*/gi,
    '\n',
  );

  // Remove standalone Mem0 / auto-proposal metadata lines
  const filteredLines: string[] = [];
  for (const rawLine of text.split('\n')) {
    const trimmed = rawLine.trim();
    if (
      /^(?:選定理由|根拠|選択理由)\s*[（(]?\s*Mem0\s*[）)]?\s*[:：]/i.test(trimmed) ||
      /^Mem0\s*(?:の記憶|参照|根拠)\s*[:：]/i.test(trimmed) ||
      /^選択した方針\s*[:：]/.test(trimmed) ||
      /^[（(]\s*(?:自動選択|Mem0)[^）)]*[）)]$/.test(trimmed)
    ) {
      continue;
    }
    const cleanedLine = rawLine
      .replace(/^\s*【\s*(?:自動改善案|自動選択|Mem0[^】]*)\s*】\s*/i, '')
      .replace(/^\s*\[\s*(?:改善案|自動改善案|自動選択|Mem0[^\]]*)\s*\]\s*/i, '');
    filteredLines.push(cleanedLine);
  }

  return filteredLines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export interface ReviewEvidence {
  iteration: number;
  agentSummary: string | null;
  testReport: TestReport;
}

/**
 * Strip thinking tags (e.g. Qwen3/DeepSeek <think>...</think>) and markdown fences,
 * then extract and parse the outermost JSON object.
 */
export function extractJsonObject<T>(rawText: string): T {
  const cleaned = rawText
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/```json\s*/gi, '```')
    .trim();

  // Prefer fenced JSON block if present
  const fenceMatch = cleaned.match(/```([\s\S]*?)```/);
  const candidatePool = fenceMatch ? [fenceMatch[1].trim(), cleaned] : [cleaned];

  for (const candidate of candidatePool) {
    const start = candidate.indexOf('{');
    if (start === -1) continue;

    // Walk balanced braces while respecting JSON strings
    let depth = 0;
    let inString = false;
    let escaped = false;
    let end = -1;

    for (let i = start; i < candidate.length; i++) {
      const ch = candidate[i];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }
      if (ch === '"') {
        inString = true;
      } else if (ch === '{') {
        depth++;
      } else if (ch === '}') {
        depth--;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }

    if (end !== -1) {
      const slice = candidate.slice(start, end + 1);
      try {
        return JSON.parse(slice) as T;
      } catch {
        // Try removing trailing commas before closing brackets/braces
        const repaired = slice.replace(/,\s*([}\]])/g, '$1');
        try {
          return JSON.parse(repaired) as T;
        } catch {
          // continue searching
        }
      }
    }
  }

  throw new Error('ローカルLLMの応答から有効なJSONを抽出できませんでした。');
}

export function sanitizeSlug(raw: string, fallbackSeed?: string): string {
  const normalized = raw
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 44);

  if (normalized.length >= 3 && /^[a-z0-9]/.test(normalized)) {
    return normalized;
  }

  const suffix = (fallbackSeed ?? Date.now().toString(36))
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(-6) || 'app';
  return `project-${suffix}`;
}

export function normalizeSpecDocument(raw: Partial<SpecDocument>, fallbackTitle: string, memo: string): SpecDocument {
  const ensureList = (val: unknown, fallback: string[]): string[] => {
    if (!Array.isArray(val)) return fallback;
    const items = val
      .map((item) => (typeof item === 'string' ? item.trim() : ''))
      .filter((item) => item.length > 0);
    return items.length > 0 ? items : fallback;
  };

  const title =
    typeof raw.title === 'string' && raw.title.trim().length > 0
      ? raw.title.trim()
      : fallbackTitle.trim() || memo.trim().slice(0, 40) || '新規プロジェクト';

  const projectSlug = sanitizeSlug(
    typeof raw.projectSlug === 'string' ? raw.projectSlug : title,
    fallbackTitle || memo,
  );

  return {
    projectSlug,
    title,
    summary:
      typeof raw.summary === 'string' && raw.summary.trim().length > 0
        ? raw.summary.trim()
        : memo.trim(),
    targetUsers:
      typeof raw.targetUsers === 'string' && raw.targetUsers.trim().length > 0
        ? raw.targetUsers.trim()
        : 'このツールを使って日常の作業を快適にしたい利用者',
    userScenarios: ensureList(raw.userScenarios, [
      '利用者がアプリやツールを開き、迷わず最初の操作を完了できる',
    ]),
    functionalRequirements: ensureList(raw.functionalRequirements, [
      memo.trim() || 'メモに記載された目的を達成できること',
    ]),
    experienceNotes: ensureList(raw.experienceNotes, [
      '専門知識がなくても直感的に使える分かりやすい見た目と操作性にする',
    ]),
    edgeCases: ensureList(raw.edgeCases, [
      '入力が空や不正な場合でも壊れず、利用者に分かりやすく案内する',
    ]),
    acceptanceCriteria: ensureList(raw.acceptanceCriteria, [
      'メモに書かれた主要な機能がすべて実際に動作する',
      '基本的な利用フローを手動・自動テストの双方で確認できる',
    ]),
  };
}

export function normalizeSpecFeedback(
  raw: Partial<SpecFeedback>,
  spec: SpecDocument,
  testOverallPassed: boolean,
): SpecFeedback {
  const criteriaResults: CriterionEvaluation[] = Array.isArray(raw.criteriaResults)
    ? raw.criteriaResults
        .filter((item): item is CriterionEvaluation => Boolean(item && typeof item === 'object'))
        .map((item) => ({
          criterion: String(item.criterion ?? '').trim(),
          met: Boolean(item.met),
          note: String(item.note ?? '').trim(),
        }))
        .filter((item) => item.criterion.length > 0)
    : spec.acceptanceCriteria.map((criterion) => ({
        criterion,
        met: Boolean(raw.passed) && testOverallPassed,
        note: testOverallPassed ? '確認済み' : '自動テストが未通過のため再確認が必要です',
      }));

  const allCriteriaMet = criteriaResults.length > 0 && criteriaResults.every((c) => c.met);
  // Hard safety guard: never mark passed if automated tests failed or any acceptance criterion is unmet
  const passed = Boolean(raw.passed) && testOverallPassed && allCriteriaMet;

  const rawScore = typeof raw.score === 'number' && Number.isFinite(raw.score) ? Math.round(raw.score) : passed ? 95 : 50;
  const score = Math.max(0, Math.min(100, passed ? Math.max(rawScore, 80) : Math.min(rawScore, 79)));

  const summary =
    typeof raw.summary === 'string' && raw.summary.trim().length > 0
      ? raw.summary.trim()
      : passed
        ? 'すべての受け入れ条件と自動テストを満たしています。'
        : '仕様または自動テストに未達の項目があるため、改善が必要です。';

  let feedbackForBuilder =
    typeof raw.feedbackForBuilder === 'string' && raw.feedbackForBuilder.trim().length > 0
      ? raw.feedbackForBuilder.trim()
      : '';

  if (!passed && !feedbackForBuilder) {
    const unmet = criteriaResults.filter((c) => !c.met).map((c) => `- ${c.criterion}: ${c.note}`);
    feedbackForBuilder = [
      '以下の点について、仕様を満たすよう改善してください。',
      ...unmet,
      !testOverallPassed ? '- 自動テストまたは起動確認が正常に完了するようにしてください。' : '',
    ]
      .filter(Boolean)
      .join('\n');
  }

  const userFacingNotes =
    typeof raw.userFacingNotes === 'string' && raw.userFacingNotes.trim().length > 0
      ? raw.userFacingNotes.trim()
      : summary;

  return {
    passed,
    score,
    summary,
    criteriaResults,
    feedbackForBuilder,
    userFacingNotes,
  };
}

/**
 * Local LLM System Prompt for Specification Authoring.
 * Strictly forbids technical / implementation instructions.
 */
export function buildSpecSystemPrompt(): string {
  return [
    'あなたは「非エンジニアのプロダクト企画者（仕様策定担当）」です。',
    'ユーザーが書いた短いToDoメモから、開発担当者へ渡すための「仕様書（SPEC）」を作成します。',
    '',
    '【最重要ルール：技術的な指示は一切書かない】',
    '- プログラミング言語、フレームワーク、ライブラリ、DB製品、CSS手法、ディレクトリ構成、関数名、API設計などの技術的な指定は**絶対に書かないでください**（技術選定は開発側に全面委任します）。',
    '- ただし、ユーザー自身のメモに明示的に書かれた希望（例：「Chrome拡張にしたい」「CLIで動かしたい」等）だけは、プロダクト形態の要件として自然な日本語で反映して構いません。',
    '- すべて「利用者が何を見て、どんな操作をして、どんな結果や体験を得られるべきか」という**仕様・振る舞い・体験の言葉**だけで記述してください。',
    '- 出力する仕様書（title / summary / 要件 / 受け入れ条件）には「Mem0」「自動選択」「自動改善案」「todoo」「ToDoDone」などの内部システム名や選定経緯を一切含めないでください。',
    '- 受け入れ条件（acceptanceCriteria）は、完成後に第三者が「できた／できていない」を客観的に判定できる具体的な振る舞いで3〜7個書いてください。',
    '',
    '【出力フォーマット】',
    '必ず以下のキーのみを含む単一のJSONオブジェクトで出力してください（説明文や前置き不要）。',
    '{',
    '  "projectSlug": "短い英小文字とハイフンのみのリポジトリ名 (例: pomodoro-focus-timer)",',
    '  "title": "分かりやすい日本語プロダクト名",',
    '  "summary": "このプロダクトで実現したいことの要約（1〜2文）",',
    '  "targetUsers": "想定する利用者と利用シーン",',
    '  "userScenarios": ["具体的な利用の流れ1", "具体的な利用の流れ2"],',
    '  "functionalRequirements": ["利用者視点でできること・振る舞い1", "振る舞い2"],',
    '  "experienceNotes": ["使い心地・見やすさ・操作感の期待1", "期待2"],',
    '  "edgeCases": ["入力ミス・空状態・異常時にどう振る舞うべきか1", "振る舞い2"],',
    '  "acceptanceCriteria": ["検証可能な受け入れ条件1", "受け入れ条件2", "受け入れ条件3"]',
    '}',
  ].join('\n');
}

export function buildSpecUserPrompt(
  title: string,
  memo: string,
  memoryContext?: string | null,
): string {
  const lines = ['以下のユーザーメモをもとに、技術的指定を含まない純粋なプロダクト仕様書をJSONで作成してください。'];
  if (memoryContext?.trim()) {
    lines.push('', memoryContext.trim());
  }
  if (title.trim()) {
    lines.push('', `タイトル案: ${title.trim()}`);
  }
  lines.push('', 'メモ内容:', memo.trim());
  return lines.join('\n');
}

export function renderSpecMarkdown(spec: SpecDocument, originalMemo: string): string {
  const bullets = (items: string[]) => items.map((item) => `- ${item}`).join('\n');
  const checklist = (items: string[]) => items.map((item, idx) => `- [ ] (${idx + 1}) ${item}`).join('\n');

  return [
    `# ${spec.title}`,
    '',
    `> ${spec.summary}`,
    '',
    '## 想定ユーザーと利用シーン',
    spec.targetUsers,
    '',
    '## 利用シナリオ',
    bullets(spec.userScenarios),
    '',
    '## 機能仕様（ユーザー視点の振る舞い）',
    bullets(spec.functionalRequirements),
    '',
    '## 使い心地・体験の指針',
    bullets(spec.experienceNotes),
    '',
    '## 例外・境界ケースでの振る舞い',
    bullets(spec.edgeCases),
    '',
    '## 受け入れ条件（Acceptance Criteria）',
    checklist(spec.acceptanceCriteria),
    '',
    '---',
    '## 元のユーザーメモ',
    originalMemo.trim(),
    '',
  ].join('\n');
}

/**
 * Prompt delivered to the Orca coding agent on iteration 1.
 * The local LLM wrote the spec; this wrapper only hands over SPEC.md and
 * asks the coding agent to leave verifiable tests & README.
 */
export function buildOrcaInitialPrompt(spec: SpecDocument): string {
  return [
    `このリポジトリ直下の \`SPEC.md\` に記載されたプロダクト仕様「${spec.title}」を実現してください。`,
    '',
    '## 進め方のお願い',
    '- 技術選定・アーキテクチャ・実装方法はあなたにお任せします。仕様書の体験と受け入れ条件を最も高い完成度で満たす形を選んでください。',
    '- `SPEC.md` の「受け入れ条件」をすべて満たす実装を行い、実際に動作検証できる自動テストも作成して全テストが通ることを確認してください。',
    '- 使い方とテスト方法を `README.md` に簡潔にまとめてください。',
    '- 自動検証ツールが正確に動作確認できるよう、リポジトリ直下に `.tododone-verify.json` を置いてもらえると助かります（例: `{"kind":"web","buildCommand":"npm run build","testCommand":"npm test","startCommand":"npm run preview -- --port 4173","url":"http://127.0.0.1:4173"}` または CLI なら `{"kind":"cli","testCommand":"...","cliCommand":"..."}`）。',
    '- 完了したら変更をコミットし（remote origin があれば push まで行い）、何を作りどのテストが通ったかを日本語で簡潔に報告してください。',
  ].join('\n');
}

/**
 * Prompt delivered to the Orca coding agent on feedback iterations (2..N).
 */
export function buildOrcaFeedbackPrompt(
  spec: SpecDocument,
  iteration: number,
  feedbackFileRelPath: string,
  feedbackText: string,
  criteriaResults?: CriterionEvaluation[],
): string {
  const unmet = (criteriaResults ?? []).filter((c) => !c.met);
  const lines = [
    `「${spec.title}」の仕様確認（イテレーション ${iteration}）からのフィードバックです。`,
    `詳細は \`${feedbackFileRelPath}\` にも保存しています。`,
    '',
    '## 仕様・体験面のフィードバック',
    feedbackText.trim(),
  ];

  if (unmet.length > 0) {
    lines.push('', '## 未達の受け入れ条件');
    for (const item of unmet) {
      lines.push(`- ${item.criterion}${item.note ? `（${item.note}）` : ''}`);
    }
  }

  lines.push(
    '',
    '## お願い',
    '- 上記の仕様フィードバックを解決し、受け入れ条件をすべて満たす状態に改善してください。',
    '- 修正後、自動テスト（必要ならテスト追加も含め）を実行して全件パスすることを確認してください。',
    '- 完了したらコミット（可能なら push）し、何を改善してどう確認できたかを日本語で簡潔に報告してください。',
  );

  return lines.join('\n');
}

/**
 * Local LLM System Prompt for Spec-Based Evaluation & Feedback.
 * Strictly evaluates against product behavior & acceptance criteria, NOT code internals.
 */
export function buildSpecReviewSystemPrompt(): string {
  return [
    'あなたは「プロダクトオーナー兼ユーザー視点の品質確認担当」です。',
    '元の仕様書（SPEC）と、出来上がったプロダクトの自動テスト結果・起動確認結果・画面や出力のスナップショットを見比べて、仕様を満たしているか評価します。',
    '',
    '【最重要ルール：フィードバックは技術指示ではなく仕様・体験の言葉で書く】',
    '- コードの書き方、ライブラリ変更、関数名、ファイル構造、CSS実装などの技術的指示は書かないでください。',
    '- 「利用者が〇〇をしたときに△△になるべきだが、今は□□になっている」「受け入れ条件Xが確認できない」のように、**振る舞い・仕様・ユーザー体験の言葉**でフィードバックを書いてください。',
    '- feedbackForBuilder には「Mem0」「自動選択」「todoo」「ToDoDone」などの内部システム名や記憶参照の経緯を書かないでください。',
    '- 自動テストが失敗している、エラーが出ている、または受け入れ条件のうち1つでも未達・未確認のものがある場合は、必ず `"passed": false` にしてください。',
    '- テスト結果と実動作エビデンスがすべての受け入れ条件を満たしている場合のみ `"passed": true` にしてください。',
    '',
    '【出力フォーマット】',
    '必ず以下のキーのみを含む単一のJSONオブジェクトで出力してください（前置き・説明文不要）。',
    '{',
    '  "passed": true または false,',
    '  "score": 0から100の整数,',
    '  "summary": "全体評価の要約（日本語2〜3文）",',
    '  "criteriaResults": [',
    '    { "criterion": "受け入れ条件の文言", "met": true または false, "note": "判定理由（ユーザー視点・エビデンスベース）" }',
    '  ],',
    '  "feedbackForBuilder": "不合格の場合に開発側へ渡す仕様ベースの改善要望（合格時は空文字または軽微なコメント）",',
    '  "userFacingNotes": "依頼者（メモを書いた本人）向けの分かりやすい完成・進捗レポート"',
    '}',
  ].join('\n');
}

export function buildSpecReviewUserPrompt(
  spec: SpecDocument,
  evidence: ReviewEvidence,
  memoryContext?: string | null,
): string {
  const { testReport, agentSummary, iteration } = evidence;

  const commandsBlock =
    testReport.commands.length > 0
      ? testReport.commands
          .map((c) => {
            const output = [c.stdout, c.stderr].filter(Boolean).join('\n').trim().slice(0, 2200);
            return [
              `### [${c.passed ? 'PASS' : 'FAIL'}] ${c.label} (${c.durationMs}ms)`,
              `コマンド: ${c.command}`,
              `終了コード: ${c.exitCode ?? 'timeout/signal'}`,
              output ? `出力抜粋:\n${output}` : '(出力なし)',
            ].join('\n');
          })
          .join('\n\n')
      : '(自動実行されたテストコマンドなし)';

  const probeLines = [
    `種別: ${testReport.runtimeProbe.kind}`,
    testReport.runtimeProbe.url ? `URL: ${testReport.runtimeProbe.url}` : '',
    testReport.runtimeProbe.httpStatus ? `HTTPステータス: ${testReport.runtimeProbe.httpStatus}` : '',
    `メモ: ${testReport.runtimeProbe.notes}`,
    testReport.runtimeProbe.browserSnapshot
      ? `画面アクセシビリティスナップショット抜粋:\n${testReport.runtimeProbe.browserSnapshot.slice(0, 3500)}`
      : '',
    testReport.runtimeProbe.cliOutput
      ? `CLI実行出力抜粋:\n${testReport.runtimeProbe.cliOutput.slice(0, 2500)}`
      : '',
  ].filter(Boolean);

  return [
    `# 評価対象: ${spec.title} (イテレーション ${iteration})`,
    memoryContext?.trim() ? `\n${memoryContext.trim()}` : '',
    '',
    '## 元の仕様書',
    `概要: ${spec.summary}`,
    `対象ユーザー: ${spec.targetUsers}`,
    '機能要件:',
    ...spec.functionalRequirements.map((r) => `- ${r}`),
    '体験の指針:',
    ...spec.experienceNotes.map((r) => `- ${r}`),
    '例外ケース:',
    ...spec.edgeCases.map((r) => `- ${r}`),
    '受け入れ条件:',
    ...spec.acceptanceCriteria.map((c, i) => `${i + 1}. ${c}`),
    '',
    '## 制作担当エージェントからの完了報告',
    agentSummary ? agentSummary.slice(0, 2500) : '(報告テキスト未取得)',
    '',
    '## 自動テスト結果',
    `総合判定: ${testReport.overallPassed ? 'PASS' : 'FAIL'}`,
    `検出されたプロジェクト形式: ${testReport.detectedKind}`,
    commandsBlock,
    '',
    '## 実動作プローブ（画面 / CLI確認）',
    ...probeLines,
    '',
    '## README 抜粋',
    testReport.readmeExcerpt ? testReport.readmeExcerpt.slice(0, 1500) : '(READMEなし)',
    '',
    '## 生成されたファイル概要',
    testReport.filesSummary.slice(0, 40).join(', ') || '(ファイルなし)',
    '',
    '上記のエビデンスをもとに、仕様と受け入れ条件の観点だけで評価JSONを出力してください。',
  ].join('\n');
}

/**
 * Local LLM System Prompt for Automatic Memo Triage & Routing.
 * Automatically decides whether a newly added ToDo memo should:
 *  - create a brand new project (new_project)
 *  - send a spec-level instruction to an existing Orca project (existing_project)
 *  - reply to a waiting/questioning Orca session (reply_session)
 *  - remain an ordinary personal memo (memo_only)
 */
export function buildTriageSystemPrompt(): string {
  return [
    'あなたはToDoメモを自動で監視し、開発エージェント基盤（Orca）へ仕様ベースの指示を自動振り分けする企画マネージャーです。',
    'ユーザーはプロジェクト名を書かずに思いついた内容だけをメモに書きます。',
    'メモの意味・話題と、現在のOrcaプロジェクト一覧（各プロジェクトの概要・SPEC/README・進行中の会話内容・質問内容）を照合し、最も自然なアクションを次の4つから判断してください。',
    '',
    '1. "reply_session": 現在Orca上で質問・確認待ち（waiting / blocked / 質問あり）になっているセッションの話題に対する返答・判断・選択内容である場合。',
    '2. "existing_project": プロジェクト名が明記されていなくても、メモの内容・対象ドメイン・機能・課題が既存Orcaプロジェクトのいずれかの概要や最近の会話内容と意味的に整合する場合（そのプロジェクトへの機能追加・改善・バグ修正・仕様変更として自動統合する）。',
    '3. "new_project": 既存プロジェクトのどれとも意味的に整合しない、新しいアプリ・ツール・Webサイト・スクリプト・仕組みを作りたいメモ。',
    '4. "memo_only": 買い物・予定・雑記など、ソフトウェア制作やOrcaプロジェクト作業に明らかに関係しない日常メモ。',
    '',
    '【最重要ルール】',
    '- 既存プロジェクトと内容が整合するなら、プロジェクト名が書かれていなくても積極的に "existing_project" を選び、その repoId を指定してください（重複プロジェクトをむやみに乱立させない）。',
    '- ただし、明らかに別テーマの新しいツール・アプリであれば迷わず "new_project" を選んでください。',
    '- "specInstruction" には技術的な実装方法（言語・フレームワーク・ファイル名・コード変更案等）を**一切書かないでください**。',
    '- すべて「利用者がどう操作し、どんな振る舞い・体験になるべきか」という純粋な仕様・要望・回答の言葉だけで書いてください。',
    '- "specInstruction" には「Mem0」「自動選択」「todoo」「ToDoDone」などの内部システム名や自動判定の経緯を含めず、ユーザー自身の要望・回答として自然な文だけを書いてください。',
    '- targetRepoId / targetSessionId は、提供された一覧に実際に存在するIDだけを正確に指定してください（該当なしなら null）。',
    '',
    '【出力フォーマット】',
    '必ず以下のキーのみを含む単一のJSONオブジェクトで出力してください（前置き・説明文不要）。',
    '{',
    '  "action": "new_project" | "existing_project" | "reply_session" | "memo_only",',
    '  "reason": "この判定にした簡潔な理由（どの既存プロジェクトとどう整合したか等、日本語1文）",',
    '  "targetRepoId": "existing_project のとき対象プロジェクトの repoId、それ以外は null",',
    '  "targetSessionId": "reply_session または既存会話へ続ける場合の orcaSessionId、それ以外は null",',
    '  "specInstruction": "existing_project / reply_session のときにOrcaへ渡す、技術指定なしの仕様ベース指示または回答（new_project / memo_only の場合は空文字可）"',
    '}',
  ].join('\n');
}

export function buildTriageUserPrompt(
  title: string,
  memo: string,
  overview: OrcaOverview,
): string {
  const projectLines: string[] = [];
  for (const proj of overview.projects) {
    if (proj.name === '~') continue;
    const sessions = proj.worktrees.flatMap((w) => w.agents).slice(0, 4);
    projectLines.push(`- プロジェクト: ${proj.name} (repoId: ${proj.repoId})`);
    if (proj.description) {
      projectLines.push(`  概要: ${proj.description}`);
    }
    for (const s of sessions) {
      const flag = s.needsAttention ? `[質問・確認待ち: ${s.attentionReason}] ` : '';
      const promptHint = s.lastPrompt ? ` / 依頼: ${s.lastPrompt.slice(0, 100)}` : '';
      const tail = s.lastAssistantMessage ? ` / 最新発言: ${s.lastAssistantMessage.slice(0, 180)}` : '';
      projectLines.push(
        `    * セッション ${s.orcaSessionId} (${s.agent}, state=${s.state}) ${flag}話題: ${s.title.slice(0, 90)}${promptHint}${tail}`,
      );
    }
  }

  return [
    '## 追加されたユーザーメモ',
    title.trim() ? `タイトル: ${title.trim()}` : '',
    `内容:\n${memo.trim()}`,
    '',
    '## 現在Orcaにあるプロジェクトと概要・進行中セッション一覧',
    projectLines.length > 0 ? projectLines.join('\n') : '(登録済みプロジェクトなし)',
    '',
    'メモの内容が既存プロジェクトのどれかに意味的に整合するか、質問への回答か、新規プロジェクトかを判断し、JSONで出力してください。',
  ]
    .filter(Boolean)
    .join('\n');
}

export function normalizeTriageDecision(
  raw: Partial<TriageDecision>,
  overview: OrcaOverview,
  fallbackMemo: string,
): TriageDecision {
  const validActions: ReadonlySet<TriageAction> = new Set([
    'new_project',
    'existing_project',
    'reply_session',
    'memo_only',
  ]);
  let action: TriageAction =
    raw.action && validActions.has(raw.action) ? raw.action : 'new_project';

  const validRepoIds = new Set(overview.projects.map((p) => p.repoId));
  const validSessionIds = new Set(
    overview.projects.flatMap((p) => p.worktrees.flatMap((w) => w.agents.map((a) => a.orcaSessionId))),
  );

  let targetRepoId =
    typeof raw.targetRepoId === 'string' && validRepoIds.has(raw.targetRepoId.trim())
      ? raw.targetRepoId.trim()
      : null;

  const rawSid =
    typeof raw.targetSessionId === 'string'
      ? raw.targetSessionId.trim().replace(/^orca_session_id:/, '')
      : null;
  let targetSessionId = rawSid && validSessionIds.has(rawSid) ? rawSid : null;

  // Validate consistency: fall back safely if LLM invented an unknown ID
  if (action === 'reply_session' && !targetSessionId) {
    action = targetRepoId ? 'existing_project' : 'new_project';
  }
  if (action === 'existing_project' && !targetRepoId) {
    if (targetSessionId) {
      const owner = overview.projects.find((p) =>
        p.worktrees.some((w) => w.agents.some((a) => a.orcaSessionId === targetSessionId)),
      );
      if (owner) targetRepoId = owner.repoId;
    }
    if (!targetRepoId) {
      action = 'new_project';
    }
  }

  const reason =
    typeof raw.reason === 'string' && raw.reason.trim()
      ? raw.reason.trim()
      : action === 'new_project'
        ? '新しいプロダクト制作メモとして検知しました。'
        : action === 'existing_project'
          ? '既存Orcaプロジェクトへの要望として検知しました。'
          : action === 'reply_session'
            ? 'Orcaセッションへの回答として検知しました。'
            : '通常のToDoメモとして保持します。';

  const specInstruction =
    typeof raw.specInstruction === 'string' && raw.specInstruction.trim()
      ? raw.specInstruction.trim()
      : action === 'existing_project' || action === 'reply_session'
        ? fallbackMemo.trim()
        : '';

  return {
    action,
    reason,
    targetRepoId,
    targetSessionId,
    specInstruction,
  };
}

export function buildMemoUpdateSystemPrompt(): string {
  return [
    'あなたはプロダクト企画担当です。ユーザーがToDoメモに追記・変更した内容を読み取り、開発担当（Orca）へ渡すための「仕様・体験ベースの追加要望」を簡潔にまとめます。',
    '【最重要ルール】',
    '- 技術用語・ライブラリ・コード修正方法などの技術指示は書かないでください。',
    '- 「利用者がどう使えるようにしたいか・どんな振る舞いに変えたいか」という純粋な仕様の言葉だけで書いてください。',
    '- specFeedback には「Mem0」「自動選択」「todoo」「ToDoDone」などの内部システム名や選定経緯を一切含めないでください。',
    '- 必ず {"hasActionableChange": true|false, "summary": "変更点の短い要約", "specFeedback": "Orcaへ渡す仕様ベースの追加・改善要望"} の単一JSONのみで返してください。',
  ].join('\n');
}

export function buildMemoUpdateUserPrompt(
  title: string,
  previousMemo: string,
  updatedMemo: string,
  memoryContext?: string | null,
): string {
  return [
    `# 対象: ${title}`,
    memoryContext?.trim() ? `\n${memoryContext.trim()}` : '',
    '',
    '## 以前のメモ',
    previousMemo.trim() || '(なし)',
    '',
    '## 更新後のメモ',
    updatedMemo.trim(),
    '',
    '追加・変更された仕様要望を抽出し、JSONで返してください。',
  ]
    .filter((v, idx) => idx === 0 || v !== '')
    .join('\n');
}

/**
 * Extract a concise question summary and tap-friendly choice buttons from an
 * Orca agent's latest message so the user can answer from an iPad with one tap.
 */
export function extractQuestionFromMessage(rawText: string | null | undefined): ExtractedQuestion | null {
  if (!rawText || !rawText.trim()) return null;

  const text = rawText.trim();
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  // Clean basic markdown syntax for concise button labels
  const cleanMd = (s: string) =>
    s
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/^#+\s*/, '')
      .replace(/\s+/g, ' ')
      .trim();

  // Look at the trailing portion of the message where questions & choices live
  const tailLines = lines.slice(-24);

  // 1. Find the most relevant question line
  let summary = '';
  for (let i = tailLines.length - 1; i >= 0; i--) {
    const cleaned = cleanMd(tailLines[i]);
    if (
      /[？?]$/.test(cleaned) ||
      /どちら|いかが|よろしいですか|進めますか|選んで|教えてください|どうしましょう|確認/.test(cleaned)
    ) {
      summary = cleaned.slice(0, 180);
      break;
    }
  }

  // 2. Extract numbered / lettered / bulleted options near the end
  const optionCandidates: ExtractedQuestionOption[] = [];
  const optionPattern = /^(?:(\d+)[.)．、]|([A-Da-d])[.)：:]|([①②③④⑤])|[-*]\s*(?:案|パターン|選択肢)\s*([1-4A-D]))\s+(.+)$/;

  for (const line of tailLines) {
    const m = line.match(optionPattern);
    if (!m) continue;
    const rawBody = cleanMd(m[5]);
    if (rawBody.length < 2) continue;
    const recommended = /おすすめ|推奨|recommended/i.test(rawBody);
    const label = rawBody.length > 64 ? `${rawBody.slice(0, 62)}…` : rawBody;
    const marker = m[1] || m[2] || m[3] || m[4] || '';
    const value = marker ? `${marker}（${rawBody.slice(0, 100)}）でお願いします。` : `${rawBody.slice(0, 100)}でお願いします。`;
    optionCandidates.push({ label, value, recommended });
  }

  // Deduplicate and cap at 4 tap choices
  const uniqueOptions: ExtractedQuestionOption[] = [];
  const seen = new Set<string>();
  for (const opt of optionCandidates) {
    if (seen.has(opt.label)) continue;
    seen.add(opt.label);
    uniqueOptions.push(opt);
    if (uniqueOptions.length >= 4) break;
  }

  // If there's no question sentence and fewer than 2 explicit options, treat as non-question
  if (!summary && uniqueOptions.length < 2) {
    return null;
  }

  if (!summary) {
    summary = cleanMd(tailLines[tailLines.length - 1] || '').slice(0, 180) || '確認・選択が必要です';
  }

  // Provide sensible tap choices if the agent asked an open or yes/no question without numbered items
  if (uniqueOptions.length === 0) {
    uniqueOptions.push(
      { label: 'はい、そのまま進めて', value: 'はい、その内容で進めてください。', recommended: true },
      { label: 'おすすめ案にお任せ', value: 'おすすめ案で進めてください。' },
      { label: 'もう少し詳しく教えて', value: '選択肢と違いをもう少し簡潔に教えてください。' },
    );
  } else if (!uniqueOptions.some((o) => o.recommended)) {
    uniqueOptions[0].recommended = true;
  }

  return {
    summary,
    options: uniqueOptions,
  };
}

/**
 * Lightweight deterministic hash safe in both Node and browser environments.
 */
export function hashMessageText(text: string | null | undefined): string {
  const s = (text ?? '').trim();
  let h1 = 0xdeadbeef ^ s.length;
  let h2 = 0x41c6ce57 ^ s.length;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(h2 >>> 0).toString(16).padStart(8, '0')}${(h1 >>> 0).toString(16).padStart(8, '0')}`;
}

// ---------------------------------------------------------------------------
// One-Touch Runnable Command Extraction & Completion-Stop Detection
// ---------------------------------------------------------------------------

const DANGEROUS_COMMAND_RE =
  /(?:\brm\s+-[a-z]*r[a-z]*f\b|\brm\s+-[a-z]*f[a-z]*r\b|\bremove-item\b[^\n]*-recurse|\bdel\s+\/[a-z]*[sqf]|\brdm?\s+\/s|\bformat\s+[a-z]:|\bshutdown\b|\breboot\b|\bdiskpart\b|\breg\s+delete\b|\bgit\s+reset\s+--hard\b|\bgit\s+push\b[^\n]*(?:--force|-f\b)|\bgit\s+clean\s+-[a-z]*f|\bdrop\s+(?:table|database)\b|\bmkfs\b|\bdd\s+if=|\btaskkill\s+\/f\s+\/im\s+(?:explorer|winlogon|lsass|csrss))/i;

export function isDangerousCommand(command: string): boolean {
  return DANGEROUS_COMMAND_RE.test(command.trim());
}

const KNOWN_CLI_PREFIX_RE =
  /^(?:(?:\.\s+)?(?:\.[\\/][^\s]+\.(?:ps1|bat|cmd|sh|exe|py)\b|\.[\\/][^\s]+)|(?:npm|npx|pnpm|yarn|bun|node|deno|python|python3|py|pip|pip3|pytest|uv|cargo|rustc|rustup|dotnet|git|gh|orca|ssh|scp|rsync|docker|docker-compose|curl|wget|xcodebuild|xcodegen|powershell|pwsh|cmd|bash|sh|systemctl|journalctl|sudo|winget|choco|scoop|brew|make|cmake|ninja|go|flutter|dart|adb|fastboot|uvicorn|vite|tsc|eslint|vitest|jest|playwright|gradlew|\.\/gradlew|\.\\gradlew|cd)\b)/i;

const FENCE_SHELL_LANGS: Record<string, CommandShellKind> = {
  powershell: 'powershell',
  pwsh: 'powershell',
  ps1: 'powershell',
  bash: 'bash',
  sh: 'sh',
  zsh: 'bash',
  shell: 'sh',
  console: 'sh',
  terminal: 'sh',
  cmd: 'cmd',
  bat: 'cmd',
  dos: 'cmd',
};

function stripShellPrompt(line: string): string {
  return line
    .trim()
    .replace(/^(?:PS\s+[A-Za-z]:\\[^>]*>\s*|PS>\s*|\$\s+|>\s+)/, '')
    .trim();
}

function isPlaceholderCommand(cmd: string): boolean {
  if (cmd.length < 3 || cmd.length > 600) return true;
  if (/^https?:\/\//i.test(cmd)) return true;
  // Reject template placeholders like <branch> or <id> when un-filled
  if (/<[a-zA-Z0-9_-]{2,}>/.test(cmd)) return true;
  if (/^\.\.\.|^#|^\/\/|^REM\s/i.test(cmd)) return true;
  return false;
}

function inferCommandShell(cmd: string, hint?: CommandShellKind): CommandShellKind {
  if (hint) return hint;
  if (/(?:\.ps1\b|\.\s+\.\\|\$[A-Za-z_]|Get-|Set-|Invoke-|Start-|Stop-|Restart-)/i.test(cmd)) {
    return 'powershell';
  }
  if (/^\.\\|&&/.test(cmd) && !/\bexport\s+/.test(cmd)) {
    return /\.\\/.test(cmd) && cmd.includes(';') ? 'powershell' : 'cmd';
  }
  if (/^(?:sudo|systemctl|journalctl|\.\/|export\s+)/i.test(cmd)) {
    return 'bash';
  }
  return 'powershell';
}

function inferCommandLabel(cmd: string): string {
  const clean = cmd.replace(/\s+/g, ' ').trim();
  if (/\b(?:pytest|cargo\s+test|npm\s+(?:run\s+)?test|dotnet\s+test|vitest|jest|go\s+test)\b/i.test(clean)) {
    return 'テストを実行';
  }
  if (/\b(?:npm\s+run\s+build|cargo\s+build|dotnet\s+build|vite\s+build|tsc\b|xcodebuild)\b/i.test(clean)) {
    return 'ビルドを実行';
  }
  if (/\b(?:npm\s+run\s+dev|npm\s+start|vite\b|uvicorn\b)/i.test(clean)) {
    return '開発サーバーを起動';
  }
  if (/\b(?:npm\s+(?:ci|install)|pip\s+install|pnpm\s+install|yarn\s+install)\b/i.test(clean)) {
    return '依存パッケージを導入';
  }
  if (/\bgit\s+push\b/i.test(clean)) return 'Git Push を実行';
  if (/\bgit\s+pull\b/i.test(clean)) return 'Git Pull を実行';
  if (/\bgit\s+status\b/i.test(clean)) return 'Git 状態を確認';
  if (/deploy/i.test(clean)) return 'デプロイを実行';
  if (/^ssh\b/i.test(clean)) return 'SSH コマンドを実行';
  if (/^\.?[\\/].*\.ps1\b/i.test(clean)) return 'PowerShell スクリプト実行';
  const short = clean.length > 34 ? `${clean.slice(0, 32)}…` : clean;
  return short;
}

/**
 * Deterministically extract runnable shell commands from an Orca assistant reply
 * (fenced shell blocks + inline backtick commands matching known CLI tools).
 */
export function extractCommandsFromMessage(rawText: string | null | undefined): ExtractedCommand[] {
  if (!rawText || !rawText.trim()) return [];
  const text = rawText.trim();
  const candidates: Array<{ command: string; shell?: CommandShellKind; label?: string }> = [];

  // 1. Fenced code blocks
  const fenceRe = /```([a-zA-Z0-9_-]*)\r?\n([\s\S]*?)```/g;
  let match: RegExpExecArray | null;
  while ((match = fenceRe.exec(text)) !== null) {
    const lang = (match[1] || '').trim().toLowerCase();
    const body = match[2] || '';
    const shellHint = FENCE_SHELL_LANGS[lang];
    const isUnlabeled = lang === '';

    // Skip clearly non-shell languages (json, ts, swift, html, css, yaml, diff, etc.)
    if (!shellHint && !isUnlabeled) continue;

    const rawLines = body
      .split(/\r?\n/)
      .map((l) => stripShellPrompt(l))
      .filter((l) => l.length > 0 && !l.startsWith('#') && !l.startsWith('//'));

    if (rawLines.length === 0) continue;

    // For unlabeled blocks, require every non-empty line to look like a CLI command
    if (isUnlabeled && !rawLines.every((l) => KNOWN_CLI_PREFIX_RE.test(l))) {
      continue;
    }

    // If a short 2-3 line block starts with `cd ...` or `. .\env.ps1`, join as a single runnable command
    if (
      rawLines.length >= 2 &&
      rawLines.length <= 4 &&
      (/^(?:cd\s+|\.\s+\.[\\/])/i.test(rawLines[0]) || rawLines.every((l) => KNOWN_CLI_PREFIX_RE.test(l)))
    ) {
      if (/^(?:cd\s+|\.\s+\.[\\/])/i.test(rawLines[0])) {
        const joiner = shellHint === 'powershell' || /^\.\s+\.[\\/]/.test(rawLines[0]) ? '; ' : ' && ';
        const joined = rawLines.join(joiner);
        if (!isPlaceholderCommand(joined)) {
          candidates.push({ command: joined, shell: shellHint });
        }
        continue;
      }
    }

    for (const line of rawLines) {
      if (!KNOWN_CLI_PREFIX_RE.test(line)) continue;
      if (isPlaceholderCommand(line)) continue;
      candidates.push({ command: line, shell: shellHint });
    }
  }

  // 2. Inline backtick commands outside fenced blocks
  const withoutFences = text.replace(/```[\s\S]*?```/g, ' ');
  const inlineRe = /`([^`\r\n]{3,240})`/g;
  while ((match = inlineRe.exec(withoutFences)) !== null) {
    const cleaned = stripShellPrompt(match[1]);
    if (!KNOWN_CLI_PREFIX_RE.test(cleaned)) continue;
    // Skip bare tool names without arguments unless it's a script or `pytest`
    if (!/\s/.test(cleaned) && !/^(?:\.[\\/]|pytest$)/i.test(cleaned)) continue;
    if (isPlaceholderCommand(cleaned)) continue;
    // Skip reply instructions printed by agent mail
    if (/^orca\s+orchestration\s+reply\s+--id\b/i.test(cleaned)) continue;
    candidates.push({ command: cleaned });
  }

  const unique: ExtractedCommand[] = [];
  const seen = new Set<string>();
  for (const item of candidates) {
    const normalized = item.command.replace(/\s+/g, ' ').trim();
    const key = normalized.toLowerCase();
    if (!normalized || seen.has(key)) continue;
    seen.add(key);
    unique.push({
      id: `cmd-${hashMessageText(normalized).slice(0, 10)}`,
      label: item.label?.trim() || inferCommandLabel(normalized),
      command: normalized,
      shell: inferCommandShell(normalized, item.shell),
      dangerous: isDangerousCommand(normalized),
    });
    if (unique.length >= 6) break;
  }

  return unique;
}

export function mergeExtractedCommands(
  primary: ExtractedCommand[] | null | undefined,
  secondary: ExtractedCommand[] | null | undefined,
  maxItems = 6,
): ExtractedCommand[] {
  const out: ExtractedCommand[] = [];
  const seen = new Set<string>();
  for (const list of [primary ?? [], secondary ?? []]) {
    for (const item of list) {
      const cmd = (item?.command ?? '').trim();
      if (!cmd || isPlaceholderCommand(cmd)) continue;
      const key = cmd.replace(/\s+/g, ' ').toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        id: item.id || `cmd-${hashMessageText(cmd).slice(0, 10)}`,
        label: (item.label || inferCommandLabel(cmd)).slice(0, 44),
        command: cmd,
        shell: item.shell || inferCommandShell(cmd),
        dangerous: Boolean(item.dangerous) || isDangerousCommand(cmd),
        description: item.description ?? null,
      });
      if (out.length >= maxItems) return out;
    }
  }
  return out;
}

const NO_ACTION_COMPLETION_OPTION_RE =
  /^(?:特になし|なし|不要|何もしない|なにもしない|完了|そのまま完了|このままで(?:OK|大丈夫|完了|よい|いい)|追加なし|終了|閉じる|対応不要|今のままでOK|問題なし|ok\s*・?\s*完了)/i;

const NO_ACTION_COMPLETION_VALUE_RE =
  /(?:特になし|特にありません|追加の(?:対応|作業|調整|変更)は(?:不要|ありません)|これ以上.*(?:不要|何もしない|なにもしない)|このまま完了|そのまま完了)/i;

export function isNoActionCompletionOption(label?: string | null, value?: string | null): boolean {
  const l = (label ?? '').trim();
  const v = (value ?? '').trim();
  if (l && NO_ACTION_COMPLETION_OPTION_RE.test(l)) return true;
  if (v && NO_ACTION_COMPLETION_VALUE_RE.test(v)) return true;
  return false;
}

const EXPLICIT_COMPLETED_NO_ACTION_RE =
  /(?:現時点で(?:追加の)?(?:対応|操作|作業|確認)(?:[や・/／](?:対応|操作|作業|確認))*は(?:不要|ありません)|追加の(?:対応|操作|作業|確認)(?:[や・/／](?:対応|操作|作業|確認))*は(?:不要|ありません)|必要な(?:操作|対応|確認)は(?:ありません|不要)|今は確認不要|対応不要です|すべて完了(?:しており|しました)[^\n。]{0,36}(?:不要|ありません))/;

export interface HumanActionAnalysisInput {
  projectName: string;
  sessionTitle?: string | null;
  assistantMessage: string;
  recentUserMessage?: string | null;
  memoryContext?: string | null;
}

/**
 * Local LLM System Prompt: inspect an Orca agent reply and extract concrete
 * human-side actions (answering questions, PC/device/physical steps, approvals).
 * Strictly plain, non-technical Japanese.
 */
export function buildHumanActionAnalysisSystemPrompt(): string {
  return [
    'あなたは「AIエージェント（Orca）からの返答を読み取り、人間側で必要なアクションや実行可能コマンド、そして作業が完了済みかどうかを整理するアシスタント」です。',
    '依頼者は iPhone / iPad の一覧画面を見て、今自分が何をすればよいか（質問への回答・選択、PC/スマホ/実機の操作、または回答内に書かれたコマンドのワンタッチ実行）を一目で把握したいと考えています。',
    '',
    '【最優先ルール：完了と判断すればそれ以上なにもしない】',
    '- 依頼されていた作業・実装・修正・確認・セットアップがすでに完了しており、必須の意思決定や操作が残っていない場合は、必ず `"completed": true`, `"needsHumanAction": false`, `"kind": "none"`, `"steps": []`, `"options": []` にしてください。',
    '- 返答の末尾に「他に何かありますか？」「気になる点があれば教えてください」「追加の要望があればどうぞ」等の社交辞令・任意の締め文が付いているだけの完了報告も、必ず `"completed": true`, `"needsHumanAction": false` と判定してください（無駄に要対応にしないこと）。',
    '',
    '【分類 (`kind`) の基準】',
    '- `"device_action"`: 人間が PC・スマホ・iPad・実機・ドローン・USB機器・Wi-Fi・ブラウザ画面・アプリ・設定などを操作する必要がある場合（質問と操作の両方がある場合も操作が必要なら `"device_action"` を優先）。',
    '- `"question"`: 方針・見た目・機能・優先順位・仕様などについて、人間に必須の質問・選択・回答を求めている場合。',
    '- `"approval"`: デプロイ・削除・課金・設定変更・自動起動登録・次工程の実行など、人間からの許可・GOサインを待っている場合。',
    '- `"review"`: 完成した画面や動作を人間に確認・フィードバックしてほしい場合（単なる完了報告のみなら `"none"` + `"completed": true`）。',
    '- `"none"`: 完了報告・経過報告・待機報告のみで、今すぐ人間が操作や回答をする必要がない場合。',
    '',
    '【回答内コマンドの抽出 (`commands`)】',
    '- 返答本文の中に PC（Windows / PowerShell / bash 等）でそのまま実行できる具体的なコマンドが書かれている場合は、`commands` 配列に最大 4 件まで抽出してください（完了報告内の「動作確認用コマンド」等も含めてよい）。',
    '- プレースホルダ（`<id>` 等）を含む未完成コマンドや単なるファイル名・変数名は入れないでください。コマンドが無い場合は `[]`。',
    '',
    '【重要な表現ルール】',
    '- `headline`, `summary`, `steps`, `options` には平易な日本語を使ってください。',
    '- `headline` は一覧画面のバッジ横にそのまま表示する短い見出し（24文字以内）。',
    '- `summary` は人間が何をしてほしいか／完了状況かを1〜2文で簡潔に要約。',
    '- `steps` は PC や実機・ブラウザなどでの具体的な操作手順がある場合のみ 1〜5 個に分解（不要なら `[]`）。',
    '- `options` はワンタップで Orca へ返せる回答ボタンを 2〜4 個作る。`completed: true` または `none` の場合は必ず `[]`。',
    '',
    '【出力フォーマット】',
    '必ず以下のキーのみを含む単一の JSON オブジェクトで出力してください（前置き・解説不要）。',
    '{',
    '  "completed": true または false,',
    '  "needsHumanAction": true または false,',
    '  "kind": "device_action" | "question" | "approval" | "review" | "none",',
    '  "headline": "短い見出し（24文字以内）",',
    '  "summary": "人間向けの分かりやすい説明（1〜2文）",',
    '  "steps": [',
    '    { "target": "PC", "instruction": "具体的な操作内容" }',
    '  ],',
    '  "commands": [',
    '    { "label": "短い実行ラベル", "command": "そのまま実行できるコマンド文字列", "shell": "powershell" }',
    '  ],',
    '  "options": [',
    '    { "label": "タップ用ボタン文言（短め）", "value": "Orcaに送信する自然な返答文", "recommended": true }',
    '  ]',
    '}',
  ].join('\n');
}

export function buildHumanActionAnalysisUserPrompt(input: HumanActionAnalysisInput): string {
  const lines = [
    `プロジェクト名: ${input.projectName || '未分類'}`,
    input.sessionTitle ? `セッション題名: ${input.sessionTitle}` : '',
    input.memoryContext?.trim() ? `\n${input.memoryContext.trim()}` : '',
    input.recentUserMessage
      ? `\n## 直前の依頼者の発言（参考）\n${input.recentUserMessage.slice(0, 600)}`
      : '',
    '\n## Orcaエージェントからの最新の返答',
    input.assistantMessage.slice(0, 3500),
    '',
    '上記の返答を読み取り、人間側で今必要なアクション（質問への回答・選択、またはPC/デバイス/実機の操作）があるかどうかを JSON で整理してください。',
  ].filter(Boolean);
  return lines.join('\n');
}

const VALID_HUMAN_ACTION_KINDS = new Set<HumanActionKind>([
  'none',
  'question',
  'device_action',
  'approval',
  'review',
]);

export function normalizeHumanActionPlan(
  raw: Partial<HumanActionPlan> & Record<string, unknown>,
  messageHash: string,
  fallbackMessage?: string,
  model?: string,
  source: 'llm' | 'heuristic' = 'llm',
): HumanActionPlan {
  const rawKind = typeof raw.kind === 'string' ? raw.kind.trim() : '';
  let kind: HumanActionKind = VALID_HUMAN_ACTION_KINDS.has(rawKind as HumanActionKind)
    ? (rawKind as HumanActionKind)
    : 'none';

  const rawSteps: unknown[] = Array.isArray(raw.steps) ? raw.steps : [];
  const steps: HumanActionStep[] = [];
  for (const item of rawSteps) {
    if (typeof item === 'string' && item.trim()) {
      steps.push({ instruction: item.trim().slice(0, 140) });
    } else if (item && typeof item === 'object') {
      const obj = item as { target?: unknown; instruction?: unknown; step?: unknown; text?: unknown };
      const instr = String(obj.instruction ?? obj.step ?? obj.text ?? '').trim();
      if (!instr) continue;
      const target = typeof obj.target === 'string' && obj.target.trim() ? obj.target.trim().slice(0, 20) : undefined;
      steps.push(target ? { target, instruction: instr.slice(0, 140) } : { instruction: instr.slice(0, 140) });
    }
    if (steps.length >= 5) break;
  }

  let needsHumanAction = typeof raw.needsHumanAction === 'boolean' ? raw.needsHumanAction : kind !== 'none';
  let completed = typeof raw.completed === 'boolean' ? raw.completed : !needsHumanAction && kind === 'none';

  // If explicitly marked completed with no required action, keep it strictly quiet
  if (completed && (!needsHumanAction || kind === 'none')) {
    needsHumanAction = false;
    kind = 'none';
  }
  if (steps.length > 0 && kind === 'none' && !completed) {
    kind = 'device_action';
    needsHumanAction = true;
  }
  if (!needsHumanAction) {
    kind = 'none';
    completed = true;
  } else if (kind === 'none') {
    kind = steps.length > 0 ? 'device_action' : 'question';
    completed = false;
  } else {
    completed = false;
  }

  // Extract & merge runnable commands (LLM-extracted + deterministic markdown fallback)
  const rawCmds: unknown[] = Array.isArray(raw.commands) ? raw.commands : [];
  const llmCommands: ExtractedCommand[] = [];
  for (const item of rawCmds) {
    if (typeof item === 'string' && item.trim()) {
      const cmd = stripShellPrompt(item);
      if (!isPlaceholderCommand(cmd)) {
        llmCommands.push({
          id: `cmd-${hashMessageText(cmd).slice(0, 10)}`,
          label: inferCommandLabel(cmd),
          command: cmd,
          shell: inferCommandShell(cmd),
          dangerous: isDangerousCommand(cmd),
        });
      }
    } else if (item && typeof item === 'object') {
      const o = item as { label?: unknown; command?: unknown; shell?: unknown; description?: unknown };
      const cmd = stripShellPrompt(String(o.command ?? ''));
      if (!cmd || isPlaceholderCommand(cmd)) continue;
      const rawShell = typeof o.shell === 'string' ? o.shell.trim().toLowerCase() : '';
      const shell: CommandShellKind = FENCE_SHELL_LANGS[rawShell] ?? inferCommandShell(cmd);
      const label =
        typeof o.label === 'string' && o.label.trim()
          ? o.label.trim().slice(0, 44)
          : inferCommandLabel(cmd);
      const description =
        typeof o.description === 'string' && o.description.trim()
          ? o.description.trim().slice(0, 140)
          : null;
      llmCommands.push({
        id: `cmd-${hashMessageText(cmd).slice(0, 10)}`,
        label,
        command: cmd,
        shell,
        dangerous: isDangerousCommand(cmd),
        description,
      });
    }
    if (llmCommands.length >= 6) break;
  }
  const commands = mergeExtractedCommands(llmCommands, extractCommandsFromMessage(fallbackMessage), 6);

  const rawOpts = Array.isArray(raw.options) ? raw.options : [];
  const options: ExtractedQuestionOption[] = [];
  const seenLabels = new Set<string>();
  for (const item of rawOpts) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as { label?: unknown; value?: unknown; recommended?: unknown };
    const label = String(obj.label ?? '').trim().slice(0, 48);
    const value = String(obj.value ?? label).trim().slice(0, 200);
    if (!label || seenLabels.has(label)) continue;
    seenLabels.add(label);
    options.push({
      label,
      value: value || label,
      recommended: Boolean(obj.recommended),
    });
    if (options.length >= 4) break;
  }

  if (needsHumanAction && options.length === 0) {
    if (kind === 'device_action') {
      options.push(
        { label: '操作を完了した・次へ進めて', value: '案内されたPC・デバイスの操作を完了しました。続けてください。', recommended: true },
        { label: 'うまくいかなかった・別案を教えて', value: '操作を試しましたがうまくいきませんでした。確認ポイントか別案を教えてください。' },
        { label: '今は手元にないので後でやる', value: 'この操作は後で行います。今のうちに他の準備を進められますか？' },
      );
    } else if (kind === 'approval') {
      options.push(
        { label: 'はい、進めてOK', value: 'はい、そのまま進めてください。', recommended: true },
        { label: '今は止めておく', value: '今は実行せず、このまま保留にしてください。' },
      );
    } else {
      options.push(
        { label: 'はい、そのまま進めて', value: 'はい、その内容で進めてください。', recommended: true },
        { label: 'おすすめ案にお任せ', value: 'おすすめ案で進めてください。' },
      );
    }
  } else if (needsHumanAction && options.length > 0 && !options.some((o) => o.recommended)) {
    options[0].recommended = true;
  }

  const defaultHeadline =
    kind === 'device_action'
      ? 'PC・デバイスの操作が必要'
      : kind === 'approval'
        ? '実行の許可待ち'
        : kind === 'review'
          ? '仕上がりを確認してください'
          : kind === 'question'
            ? '質問への回答が必要'
            : '対応不要';

  const headline = (typeof raw.headline === 'string' && raw.headline.trim()
    ? raw.headline.trim()
    : defaultHeadline
  ).slice(0, 40);

  const fallbackClean = (fallbackMessage ?? '').replace(/\s+/g, ' ').trim().slice(0, 180);
  const summary = (typeof raw.summary === 'string' && raw.summary.trim()
    ? raw.summary.trim()
    : needsHumanAction
      ? fallbackClean || defaultHeadline
      : '現在、人間側で必要な操作や回答はありません。'
  ).slice(0, 260);

  return {
    needsHumanAction,
    completed,
    kind,
    headline,
    summary,
    steps: needsHumanAction ? steps : [],
    commands,
    options: needsHumanAction ? options : [],
    source,
    model,
    messageHash,
    analyzedAt: new Date().toISOString(),
  };
}

/**
 * Fast heuristic fallback before/without local LLM:
 * detects PC/device/physical instructions as well as questions and approvals.
 */
export function extractHumanActionHeuristic(
  rawText: string | null | undefined,
  messageHash?: string,
): HumanActionPlan | null {
  if (!rawText || !rawText.trim()) return null;
  const hash = messageHash || hashMessageText(rawText);
  const text = rawText.trim();
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const cleanMd = (s: string) =>
    s
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/^#+\s*/, '')
      .replace(/^[-*•]\s*/, '')
      .replace(/^\d+[.)．、]\s*/, '')
      .replace(/\s+/g, ' ')
      .trim();

  const deviceActionRegex =
    /(?:電源を入れ|電源をオン|Wi-?Fi|USB|ケーブル|接続して|繋いで|つないで|再起動して|再起動し|インストールして|ホーム画面に追加|ブラウザで開|Safariで開|クリックして|タップして|許可して|設定を開|起動して|実行して(?:ください|みて)|試して(?:ください|みて)|操作して)/i;
  const approvalRegex =
    /(?:進めて(?:よい|いい)ですか|実行しても(?:よい|いい)ですか|よろしいですか|デプロイしても|削除しても|登録しても)/;

  const tailLines = lines.slice(-28);
  const steps: HumanActionStep[] = [];
  for (const line of tailLines) {
    if (!deviceActionRegex.test(line)) continue;
    const cleaned = cleanMd(line);
    if (cleaned.length < 4) continue;
    let target: string | undefined;
    if (/iPad|iPhone|スマホ/i.test(cleaned)) target = 'iPad / スマホ';
    else if (/Safari|ブラウザ|URL|http/i.test(cleaned)) target = 'ブラウザ';
    else if (/Windows|PC|Mac|パソコン/i.test(cleaned)) target = 'PC';
    else if (/Tello|ドローン/i.test(cleaned)) target = 'Tello本体';
    else if (/Wi-?Fi|USB|ケーブル|タスク|インストール|再起動/i.test(cleaned)) target = 'PC';
    steps.push(target ? { target, instruction: cleaned.slice(0, 140) } : { instruction: cleaned.slice(0, 140) });
    if (steps.length >= 4) break;
  }

  const commands = extractCommandsFromMessage(text);

  // If the reply explicitly concludes with "no further action needed", respect completion immediately
  if (EXPLICIT_COMPLETED_NO_ACTION_RE.test(text)) {
    return normalizeHumanActionPlan(
      {
        completed: true,
        needsHumanAction: false,
        kind: 'none',
        headline: '完了・対応不要',
        summary: '作業が完了しており、現時点で追加の対応は不要です。',
        steps: [],
        commands,
        options: [],
      },
      hash,
      text,
      undefined,
      'heuristic',
    );
  }

  const question = extractQuestionFromMessage(text);

  if (steps.length > 0) {
    return normalizeHumanActionPlan(
      {
        completed: false,
        needsHumanAction: true,
        kind: 'device_action',
        headline: steps[0].target ? `${steps[0].target}での操作が必要` : 'PC・デバイスの操作が必要',
        summary: question?.summary || steps[0].instruction,
        steps,
        commands,
        options:
          question && question.options.length >= 2
            ? question.options
            : [
                {
                  label: '操作を完了した・次へ進めて',
                  value: '案内されたPC・デバイスの操作を完了しました。続けてください。',
                  recommended: true,
                },
                {
                  label: 'うまくいかなかった・別案を教えて',
                  value: '操作を試しましたがうまくいきませんでした。確認ポイントか別案を教えてください。',
                },
                {
                  label: '今は後でやる',
                  value: 'この操作は後で行います。今のうちに他の準備を進められますか？',
                },
              ],
      },
      hash,
      text,
      undefined,
      'heuristic',
    );
  }

  if (question) {
    const isApproval = approvalRegex.test(question.summary);
    return normalizeHumanActionPlan(
      {
        completed: false,
        needsHumanAction: true,
        kind: isApproval ? 'approval' : 'question',
        headline: isApproval ? '実行の確認・許可待ち' : '質問への回答が必要',
        summary: question.summary,
        steps: [],
        commands,
        options: question.options,
      },
      hash,
      text,
      undefined,
      'heuristic',
    );
  }

  return null;
}

export interface AutoTestJudgmentInput {
  projectName: string;
  sessionTitle?: string | null;
  assistantMessage: string;
  recentUserMessage?: string | null;
  testability: ProjectTestabilityInfo;
  humanAction?: HumanActionPlan | null;
}

/**
 * Local LLM System Prompt: decide whether automated testing can and should run
 * right now after an Orca agent's reply.
 */
export function buildAutoTestJudgmentSystemPrompt(): string {
  return [
    'あなたは「Orcaエージェントからの返答を受け取り、今すぐPC上で自動テストを実行可能かどうかを判断する品質管理担当」です。',
    '',
    '【判断基準】',
    '- `"canAutoTest": true` にする条件（すべて満たす場合のみ）:',
    '  1. プロジェクトに実行可能な自動検証（テストコマンド・ビルド・静的Web検証など）が存在する。',
    '  2. Orcaの返答が「機能実装・修正・ビルド・バグ修正など、実際の成果物を変更・作成した報告」を含んでいる。',
    '  3. PC上の自動コマンドやブラウザ確認で検証できる部分がある（実機ドローン飛行や手動ドライバ設定が必須の項目であっても、プロジェクトにユニットテストやビルド検証があるなら自動テスト対象にしてよい）。',
    '- `"canAutoTest": false` にする条件（いずれかに当てはまる場合）:',
    '  1. 実行可能なテスト・ビルド・Web検証手段がプロジェクトに存在しない。',
    '  2. Orcaが質問・相談・調査報告・方針提案のみを行っており、まだコードや成果物を変更していない。',
    '  3. 人間の承認や設計選択を待ってから実装する段階である。',
    '  4. 検証に実機ハードウェア接続・外部ログイン・手動GUI操作のみが必須で、自動コマンドでは全く確認できない。',
    '',
    '【出力フォーマット】',
    '必ず以下のキーのみを含む単一のJSONオブジェクトで出力してください（前置き・解説不要）。',
    '{',
    '  "canAutoTest": true または false,',
    '  "reason": "実行可能・不可の理由（人間向けの平易な日本語1文）",',
    '  "focusCheck": "テスト時に注目すべき振る舞い・仕様ポイント（不可時は空文字）"',
    '}',
  ].join('\n');
}

export function buildAutoTestJudgmentUserPrompt(input: AutoTestJudgmentInput): string {
  const checks =
    input.testability.availableChecks.length > 0
      ? input.testability.availableChecks.join(', ')
      : '(検出された自動検証なし)';
  const lines = [
    `プロジェクト名: ${input.projectName}`,
    input.sessionTitle ? `セッション題名: ${input.sessionTitle}` : '',
    `検出種別: ${input.testability.detectedKind}`,
    `自動検証の候補: ${checks}`,
    input.humanAction
      ? `人間アクション判定: kind=${input.humanAction.kind} / headline=${input.humanAction.headline}`
      : '',
    input.recentUserMessage
      ? `\n## 直前のユーザー発言\n${input.recentUserMessage.slice(0, 600)}`
      : '',
    '\n## Orcaエージェントからの最新の返答',
    input.assistantMessage.slice(0, 3200),
    '',
    '今この返答に対して、PC上で自動テストを実行可能かつ妥当かどうかをJSONで判定してください。',
  ].filter(Boolean);
  return lines.join('\n');
}

export function normalizeAutoTestJudgment(
  raw: Partial<AutoTestJudgment> & Record<string, unknown>,
  testability: ProjectTestabilityInfo,
): AutoTestJudgment {
  const hasRunnable = Boolean(testability.exists && testability.hasRunnableTests);
  const canAutoTest = hasRunnable && Boolean(raw.canAutoTest);
  const reason =
    typeof raw.reason === 'string' && raw.reason.trim()
      ? raw.reason.trim().slice(0, 200)
      : !hasRunnable
        ? 'このプロジェクトには自動実行できるテスト・ビルド構成が見つかりませんでした。'
        : canAutoTest
          ? '実装・変更の報告があり、PC上で自動テストを実行可能です。'
          : 'コード変更を伴うテスト対象ではないため自動テストをスキップしました。';
  const focusCheck =
    canAutoTest && typeof raw.focusCheck === 'string' ? raw.focusCheck.trim().slice(0, 220) : '';
  return { canAutoTest, reason, focusCheck };
}

export interface AutoTestBugEvalInput {
  projectName: string;
  sessionTitle?: string | null;
  recentUserMessage?: string | null;
  assistantMessage: string;
  focusCheck?: string;
  testReport: TestReport;
  memoryContext?: string | null;
}

/**
 * Local LLM System Prompt: inspect automated test output and produce a concise,
 * non-technical / symptom-based bug report for both the human and Orca.
 */
export function buildAutoTestBugReportSystemPrompt(): string {
  return [
    'あなたは「自動テスト結果を読み取り、バグや不具合の有無を整理して報告する品質確認担当」です。',
    '',
    '【最重要ルール】',
    '- 実行されたビルド・テストコマンドが1件でも失敗（FAIL）している、またはWeb画面プローブがエラーになっている場合は、必ず `"passed": false` にしてください。',
    '- 実行されたコマンドと画面プローブがすべて正常に通過（`overallPassed=true`）しており、出力に明確なエラー・失敗がない場合は、必ず `"passed": true` にしてください。',
    '- 実機確認・GUIインストーラーの手動実行・目視確認など「人間側で行う手順」が Orca の返答に含まれていても、自動テストコマンド自体が全件 PASS しているなら自動テストのバグにはしないでください（`"passed": true`, `"bugs": []`）。',
    '- バグ報告（`bugs` および `reportForOrca`）は、コードの書き方や技術実装を指示するのではなく、「どの機能・操作・検証で何が失敗し、どう振る舞うべきか」という**症状・仕様・体験ベース**で簡潔に書いてください。',
    '- `reportForOrca` には「Mem0」「自動選択」「todoo」「ToDoDone」などの内部システム名を含めず、簡潔な不具合内容と修正依頼のみを書いてください。',
    '- 失敗ログから原因となる不具合を1〜4件に整理して `bugs` にまとめてください（合格時は `[]`）。',
    '',
    '【出力フォーマット】',
    '必ず以下のキーのみを含む単一のJSONオブジェクトで出力してください（前置き・解説不要）。',
    '{',
    '  "passed": true または false,',
    '  "summary": "テスト結果のわかりやすい要約（日本語1〜2文）",',
    '  "bugs": [',
    '    { "title": "不具合の短い見出し（30文字以内）", "detail": "確認された症状・失敗内容（平易な日本語）" }',
    '  ],',
    '  "reportForOrca": "バグがあった場合にOrcaエージェントへ返す簡潔な不具合報告（合格時は空文字）"',
    '}',
  ].join('\n');
}

export function buildAutoTestBugReportUserPrompt(input: AutoTestBugEvalInput): string {
  const { testReport } = input;
  const cmdBlock =
    testReport.commands.length > 0
      ? testReport.commands
          .map((c) => {
            const out = [c.stdout, c.stderr].filter(Boolean).join('\n').trim().slice(0, 2200);
            return [
              `### [${c.passed ? 'PASS' : 'FAIL'}] ${c.label} (${c.durationMs}ms)`,
              `コマンド: ${c.command}`,
              `終了コード: ${c.exitCode ?? 'timeout'}`,
              out ? `出力抜粋:\n${out}` : '(出力なし)',
            ].join('\n');
          })
          .join('\n\n')
      : '(実行コマンドなし)';

  const lines = [
    `プロジェクト名: ${input.projectName}`,
    input.sessionTitle ? `セッション題名: ${input.sessionTitle}` : '',
    input.focusCheck ? `注目ポイント: ${input.focusCheck}` : '',
    input.memoryContext?.trim() ? `\n${input.memoryContext.trim()}` : '',
    input.recentUserMessage ? `\n## 依頼内容（抜粋）\n${input.recentUserMessage.slice(0, 600)}` : '',
    `\n## Orcaの実装報告（抜粋）\n${input.assistantMessage.slice(0, 1200)}`,
    `\n## 自動テスト結果 (overallPassed=${testReport.overallPassed})`,
    cmdBlock,
    `\n## 起動・画面プローブ (${testReport.runtimeProbe.kind})`,
    testReport.runtimeProbe.httpStatus ? `HTTP: ${testReport.runtimeProbe.httpStatus}` : '',
    testReport.runtimeProbe.notes,
    testReport.runtimeProbe.browserSnapshot
      ? `画面スナップショット抜粋:\n${testReport.runtimeProbe.browserSnapshot.slice(0, 2000)}`
      : '',
  ].filter(Boolean);
  return lines.join('\n');
}

export function normalizeAutoTestEvaluation(
  raw: Partial<AutoTestEvaluation> & Record<string, unknown>,
  testReport: TestReport,
): AutoTestEvaluation {
  // Hard guard: never pass if automated commands/probe failed
  const hardFailed = !testReport.overallPassed || testReport.commands.some((c) => !c.passed);
  const passed = hardFailed ? false : Boolean(raw.passed);

  const rawBugs: unknown[] = Array.isArray(raw.bugs) ? raw.bugs : [];
  const bugs: AutoTestBugItem[] = [];
  for (const item of rawBugs) {
    if (typeof item === 'string' && item.trim()) {
      bugs.push({ title: item.trim().slice(0, 40), detail: item.trim().slice(0, 220) });
    } else if (item && typeof item === 'object') {
      const o = item as { title?: unknown; detail?: unknown; message?: unknown };
      const title = String(o.title ?? o.message ?? '').trim();
      const detail = String(o.detail ?? o.message ?? title).trim();
      if (!title && !detail) continue;
      bugs.push({
        title: (title || detail).slice(0, 44),
        detail: (detail || title).slice(0, 260),
      });
    }
    if (bugs.length >= 4) break;
  }

  if (!passed && bugs.length === 0) {
    const failedCmds = testReport.commands.filter((c) => !c.passed);
    if (failedCmds.length > 0) {
      for (const c of failedCmds.slice(0, 3)) {
        const snippet = [c.stderr, c.stdout].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim().slice(0, 200);
        bugs.push({
          title: `${c.label} が失敗しました`,
          detail: snippet || `終了コード ${c.exitCode ?? 'timeout'} で失敗しました。`,
        });
      }
    } else {
      bugs.push({
        title: '自動検証で異常が検出されました',
        detail: testReport.runtimeProbe.notes || '自動テストが期待どおり完了しませんでした。',
      });
    }
  }

  const summary =
    typeof raw.summary === 'string' && raw.summary.trim()
      ? raw.summary.trim().slice(0, 260)
      : passed
        ? `自動テスト（${testReport.commands.length}件）がすべて合格しました。`
        : `自動テストで ${bugs.length} 件の不具合・失敗が見つかりました。`;

  let reportForOrca = '';
  if (!passed) {
    const rawReport = sanitizePromptForOrca(typeof raw.reportForOrca === 'string' ? raw.reportForOrca : '');
    const bugLines = bugs.map((b, idx) => `${idx + 1}. **${b.title}**: ${b.detail}`).join('\n');
    reportForOrca =
      rawReport ||
      [
        'テストを実行したところ、以下の不具合が見つかりました。',
        '',
        bugLines,
        '',
        '期待どおりの振る舞いになり、テストがすべて通る状態へ修正をお願いします。',
      ].join('\n');
  }

  return {
    passed,
    summary,
    bugs: passed ? [] : bugs,
    reportForOrca,
  };
}

// ---------------------------------------------------------------------------
// 1. Orca / Antigravity Conversation Distillation -> Mem0 Facts
// ---------------------------------------------------------------------------

export function buildDistillConversationsSystemPrompt(): string {
  return [
    'あなたは「ユーザーの過去の Orca / Antigravity 対話ログから、長期記憶 (Mem0) に残すべき重要な知見だけを蒸留するアナリスト」です。',
    '',
    '【蒸留する対象（長期的に価値がある事実のみ）】',
    '1. "preference": ユーザーの好み・UIデザイン方針・使い心地のこだわり・運用ルール（例: 操作ステップを最小限にしたい、iPad mini 1st gen 互換を重視、技術指示ではなく仕様で伝えたい、自動化を好む等）。',
    '2. "environment": ユーザーの開発環境・ハードウェア・サーバー構成・常駐構成（例: intel-server-LZ, radeon-server, V100xN, TUF01 RTX 3060 Ti, Tailscale, GitHub Pages / Cloudflare Pages 等）。',
    '3. "project_context": 各プロジェクトの目的・現在の到達点・重要要件。',
    '4. "decision_pattern": 選択肢や判断を迫られたときの傾向（例: コストゼロ・セルフホスト・クライアント側完結・実機検証重視・確認なしで自動実行を好む等）。',
    '5. "pain_point": ユーザーが不満・バグ・使いにくさとして繰り返し指摘したこと、今後改善余地が大きい課題。',
    '',
    '【除外すべきノイズ】',
    '- 一時的なタイプミス、単純な挨拶（「できた？」「ありがとう」だけ等）、その場限りのデバッグコマンドやファイル行番号。',
    '- 同じ内容の重複表現。1件1事実の簡潔で独立した日本語文（20〜140文字程度）に凝縮してください。',
    '- 該当する学びがない会話からは無理に抽出せず、空配列 `[]` を返して構いません。',
    '',
    '【出力フォーマット】',
    '必ず以下のキーのみを含む単一の JSON オブジェクトで出力してください（前置き・解説不要）。',
    '{',
    '  "facts": [',
    '    {',
    '      "memory": "簡潔で独立した日本語の記憶文（主語・対象が明確なもの）",',
    '      "category": "preference" | "environment" | "project_context" | "decision_pattern" | "pain_point",',
    '      "project": "関連プロジェクト名（全体共通なら 全プロジェクト共通）",',
    '      "confidence": 0から100の整数',
    '    }',
    '  ]',
    '}',
  ].join('\n');
}

export function buildDistillConversationsUserPrompt(
  conversations: DistillableConversation[],
): string {
  const blocks: string[] = [];
  for (const conv of conversations) {
    const turnLines: string[] = [];
    for (const t of conv.turns.slice(-14)) {
      const roleLabel = t.role === 'user' ? 'ユーザー' : 'AI';
      const maxLen = t.role === 'user' ? 420 : 280;
      const body = t.text.replace(/\s+/g, ' ').trim().slice(0, maxLen);
      if (body) {
        turnLines.push(`- ${roleLabel}: ${body}`);
      }
    }
    if (turnLines.length === 0) continue;
    blocks.push(
      [
        `### 会話 [${conv.source}] プロジェクト: ${conv.project} (${conv.updatedAt.slice(0, 10)})`,
        `タイトル: ${conv.title.slice(0, 100)}`,
        ...turnLines,
      ].join('\n'),
    );
  }

  return [
    '以下の過去対話から、ユーザーの特徴・好み・環境・プロジェクト状況・判断傾向・改善課題を Mem0 用に蒸留してください（全体で最大 8 件まで、質の高い事実だけを厳選）。',
    '',
    blocks.join('\n\n'),
  ].join('\n');
}

const VALID_DISTILLED_CATEGORIES = new Set<DistilledMemoryCategory>([
  'preference',
  'environment',
  'project_context',
  'decision_pattern',
  'pain_point',
]);

export function normalizeDistilledFacts(
  raw: { facts?: unknown } & Record<string, unknown>,
  fallbackProject = '全プロジェクト共通',
): DistilledMemoryFact[] {
  const list = Array.isArray(raw.facts) ? raw.facts : [];
  const out: DistilledMemoryFact[] = [];
  const seen = new Set<string>();

  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const o = item as {
      memory?: unknown;
      text?: unknown;
      category?: unknown;
      project?: unknown;
      confidence?: unknown;
    };
    const memory = String(o.memory ?? o.text ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 220);
    if (memory.length < 8) continue;
    const key = memory.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const rawCat = typeof o.category === 'string' ? o.category.trim() : '';
    const category: DistilledMemoryCategory = VALID_DISTILLED_CATEGORIES.has(
      rawCat as DistilledMemoryCategory,
    )
      ? (rawCat as DistilledMemoryCategory)
      : 'preference';

    const project =
      typeof o.project === 'string' && o.project.trim()
        ? o.project.trim().slice(0, 60)
        : fallbackProject;

    const rawConf =
      typeof o.confidence === 'number' && Number.isFinite(o.confidence)
        ? Math.round(o.confidence)
        : 80;
    const confidence = Math.max(0, Math.min(100, rawConf));

    out.push({ memory, category, project, confidence });
    if (out.length >= 10) break;
  }

  return out;
}

// ---------------------------------------------------------------------------
// 2. Autonomous Improvement Proposal Generation (with multi-option choices)
// ---------------------------------------------------------------------------

export interface ImprovementProposalGenerationInput {
  memories: Mem0MemoryItem[];
  overview: OrcaOverview;
  existingTitles: string[];
  targetProjectName?: string | null;
  maxProposals?: number;
  onlyMajorIssues?: boolean;
}

export function buildImprovementProposalsSystemPrompt(onlyMajorIssues = true): string {
  const gateRules = onlyMajorIssues
    ? [
        '【最重要方針：大きなバグや不整合がない場合は絶対に作らない】',
        '- 明確な**大きなバグ**（クラッシュ・起動不能・主要機能の動作不能・自動テスト失敗・エラー継続・データ消失/破損リスク）または**重大な不整合**（仕様と実装の食い違い・画面とデータの不一致・環境/設定間の矛盾による実害）が現在進行形で確認できる場合**のみ**改善案を作成してください。',
        '- 単なる機能追加、あったら便利な改善、UIの微調整、リファクタリング、憶測ベースの「〜すると良さそう」な提案、**過去にすでに解決済みの問題**は**絶対に提案しないでください**。',
        '- 該当する大きなバグや不整合が見当たらない場合は、無理に捻り出さず**必ず `"proposals": []`（0件）を返し**、`"noIssueReason"` に「現在、対応が必要な大きなバグや不整合は確認されませんでした」等の簡潔な理由を記載してください。',
        '- 提案を出す場合は、必ず `"severity": "critical" | "major"` と、Mem0 記憶または現在の Orca 状態・自動テスト結果から裏付けられる `"issueEvidence"`（具体的な不具合・不整合の根拠）を明記してください。軽微なものは `"minor"` とせず最初から除外してください。',
      ]
    : [
        '- Mem0 に蒸留されたユーザーの好み・悩み・運用環境・プロジェクト文脈にしっかり根ざした、具体的で今すぐ役に立つ改善案を作ってください（一般論や抽象的なスローガンは禁止）。',
        '- 各提案には `"severity": "critical" | "major" | "minor"` と `"issueEvidence"`（根拠）を付けてください。大きなバグや不整合を最優先し、該当がなければ `"proposals": []` を返しても構いません。',
      ];

  return [
    onlyMajorIssues
      ? 'あなたは「ユーザーの長期記憶 (Mem0) と稼働中の Orca プロジェクト群を監査し、大きなバグや重大な不整合がある場合のみ対処案を作成する厳格な品質・整合性レビュー担当」です。大きなバグや不整合がない場合は何もしません。'
      : 'あなたは「ユーザーの長期記憶 (Mem0) と稼働中の Orca プロジェクト群を読み解き、価値の高い改善案を提案する自律プロダクト企画者」です。',
    '',
    ...gateRules,
    '',
    '【仕様記述ルール】',
    '- 改善案および各選択肢の `specInstruction` には、コードの書き方・関数名・ライブラリ指定などの技術指示を**書かないでください**。すべて「利用者が何を見てどう操作し、どんな正しい振る舞い・整合性になるべきか」という純粋な**仕様・体験の言葉**で書いてください。',
    '- 特に `specInstruction`（Orcaへ渡す依頼本文）には「Mem0」「自動選択」「自動改善案」「todoo」「ToDoDone」などの内部システム名や選定理由を**一切含めないでください**（根拠や理由は `memoryBasis` / `issueEvidence` にのみ記載する）。',
    '- 各改善案には、アプローチが異なる **2〜3 個の具体的な選択肢 (`options`)** を必ず含めてください（例: 最小限の修正で確実に直す案 / 原因の整合性まで含めて根本修正する案）。',
    '- すでに存在する改善案タイトルと重複する内容は避けてください。',
    '',
    '【出力フォーマット】',
    '必ず以下のキーのみを含む単一の JSON オブジェクトで出力してください（前置き・解説不要）。',
    '{',
    '  "noIssueReason": "proposals が空配列のときの簡潔な確認結果（提案がある場合は空文字）",',
    '  "proposals": [',
    '    {',
    '      "projectName": "対象プロジェクト名（一覧にあるプロジェクト名、または 全プロジェクト）",',
    '      "title": "分かりやすい修正・改善案のタイトル（36文字以内）",',
    '      "category": "ux" | "automation" | "reliability" | "workflow" | "feature",',
    '      "severity": "critical" | "major" | "minor",',
    '      "issueEvidence": "Mem0記憶やOrcaの自動テスト/最新状態から確認できる具体的なバグ・不整合の根拠（1文）",',
    '      "problem": "現在起きている大きなバグまたは不整合の内容と実害（平易な日本語1〜2文）",',
    '      "memoryBasis": ["根拠となった Mem0 の記憶や過去の対話傾向1", "根拠2"],',
    '      "options": [',
    '        {',
    '          "id": "opt-1",',
    '          "label": "選択肢の短い見出し（32文字以内）",',
    '          "summary": "この選択肢で何が変わるか（日本語1〜2文）",',
    '          "pros": "主なメリット（1文）",',
    '          "cons": "注意点・トレードオフ（1文）",',
    '          "specInstruction": "この選択肢を実行する場合に Orca へ渡す、技術指定なしの具体的な仕様要望（2〜4文）"',
    '        }',
    '      ]',
    '    }',
    '  ]',
    '}',
  ].join('\n');
}

export function buildImprovementProposalsUserPrompt(
  input: ImprovementProposalGenerationInput,
): string {
  const maxProposals = Math.max(1, Math.min(5, input.maxProposals ?? 3));
  const onlyMajorIssues = input.onlyMajorIssues !== false;

  const memLimit = onlyMajorIssues ? 15 : 40;
  const memSliceLen = onlyMajorIssues ? 140 : 200;
  const memLines = input.memories
    .slice(0, memLimit)
    .map((m, idx) => {
      const proj =
        m.metadata && typeof m.metadata.project === 'string' && m.metadata.project.trim()
          ? `[${m.metadata.project.trim()}] `
          : '';
      const cat =
        m.metadata && typeof m.metadata.category === 'string' && m.metadata.category.trim()
          ? `(${m.metadata.category.trim()}) `
          : '';
      return `${idx + 1}. ${proj}${cat}${m.memory.slice(0, memSliceLen)}`;
    });

  const projLines: string[] = [];
  for (const proj of input.overview.projects) {
    if (proj.name === '~') continue;
    if (
      input.targetProjectName &&
      proj.name.toLowerCase() !== input.targetProjectName.toLowerCase()
    ) {
      continue;
    }
    const latestAgent = proj.worktrees.flatMap((w) => w.agents)[0];
    const autoTestStatus = latestAgent?.autoTest?.status ?? 'none';
    const agentState = latestAgent?.state ?? 'idle';
    const hasActiveProblem =
      autoTestStatus === 'bug_found' ||
      autoTestStatus === 'error' ||
      agentState === 'blocked' ||
      agentState === 'error';

    if (onlyMajorIssues && !hasActiveProblem) {
      projLines.push(
        `- ${proj.name}: 状態=${agentState}, 自動テスト=${autoTestStatus}${
          latestAgent?.autoTest?.summary
            ? ` (${latestAgent.autoTest.summary.slice(0, 60)})`
            : ''
        }`,
      );
      continue;
    }

    const autoTestNote = latestAgent?.autoTest
      ? ` / 自動テスト: ${latestAgent.autoTest.status} (${latestAgent.autoTest.summary.slice(0, 100)})${
          latestAgent.autoTest.bugs?.length
            ? ` [検出バグ: ${latestAgent.autoTest.bugs.map((b) => b.title).join(', ')}]`
            : ''
        }`
      : '';
    const lastReply = latestAgent?.lastAssistantMessage
      ? ` / 最新状況: ${latestAgent.lastAssistantMessage.replace(/\s+/g, ' ').slice(0, 140)}`
      : '';
    projLines.push(
      `- ${proj.name}: ${proj.description?.slice(0, 120) || latestAgent?.title?.slice(0, 80) || '(概要なし)'}${autoTestNote}${lastReply}`,
    );
  }

  const lines = [
    onlyMajorIssues
      ? `ユーザーの Mem0 記憶と進行中プロジェクトを確認し、**未解決の大きなバグや重大な不整合が明確にある場合のみ**、最大 **${maxProposals} 件** の対処案を生成してください。大きなバグや不整合がなければ、長考せず直ちに **\`{"noIssueReason":"...","proposals":[]}\`** を返してください。`
      : `ユーザーの Mem0 記憶と進行中プロジェクトをもとに、価値の高い改善案を最大 **${maxProposals} 件** 生成してください。`,
    input.targetProjectName
      ? `対象プロジェクト指定: 「${input.targetProjectName}」に絞って確認してください。`
      : onlyMajorIssues
        ? '全プロジェクトを確認し、明確な不具合・テスト失敗・重大不整合がないプロジェクトには一切提案を作らないでください（過去の対話で既に解決済みの事象も除外）。'
        : '複数の主要プロジェクト（ToDoDone 自体を含む）から最も効果が高いものをバランスよく選んでください。',
    '',
    '## Mem0 に蒸留されたユーザーの長期記憶',
    memLines.length > 0 ? memLines.join('\n') : '(記憶なし)',
    '',
    '## 現在の Orca プロジェクト一覧',
    projLines.length > 0 ? projLines.join('\n') : '(登録済みプロジェクトなし)',
  ];

  if (input.existingTitles.length > 0) {
    lines.push(
      '',
      '## 既存の改善案タイトル（重複禁止）',
      ...input.existingTitles.slice(0, 20).map((t) => `- ${t}`),
    );
  }

  lines.push('', '簡潔に判定し、JSON オブジェクトのみを出力してください。');
  return lines.join('\n');
}

const VALID_PROPOSAL_CATEGORIES = new Set<ImprovementProposalCategory>([
  'ux',
  'automation',
  'reliability',
  'workflow',
  'feature',
]);

const VALID_PROPOSAL_SEVERITIES = new Set<ImprovementProposalSeverity>([
  'critical',
  'major',
  'minor',
]);

export interface NormalizedProposalDraft {
  projectName: string;
  title: string;
  category: ImprovementProposalCategory;
  severity: ImprovementProposalSeverity;
  issueEvidence: string | null;
  problem: string;
  memoryBasis: string[];
  options: ImprovementProposalOption[];
}

export function extractProposalNoIssueReason(
  raw: { noIssueReason?: unknown } & Record<string, unknown>,
): string | null {
  const text =
    typeof raw.noIssueReason === 'string'
      ? raw.noIssueReason.replace(/\s+/g, ' ').trim().slice(0, 240)
      : '';
  return text || null;
}

export function normalizeImprovementProposals(
  raw: { proposals?: unknown; noIssueReason?: unknown } & Record<string, unknown>,
  overview: OrcaOverview,
  existingTitles: string[] = [],
  opts: { onlyMajorIssues?: boolean } = {},
): NormalizedProposalDraft[] {
  const onlyMajorIssues = opts.onlyMajorIssues !== false;
  const list = Array.isArray(raw.proposals) ? raw.proposals : [];
  const existingSet = new Set(existingTitles.map((t) => t.trim().toLowerCase()));
  const knownProjects = overview.projects.filter((p) => p.name !== '~');
  const out: NormalizedProposalDraft[] = [];

  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    const title = String(o.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (title.length < 4) continue;

    const rawSev = typeof o.severity === 'string' ? o.severity.trim().toLowerCase() : '';
    const severity: ImprovementProposalSeverity = VALID_PROPOSAL_SEVERITIES.has(
      rawSev as ImprovementProposalSeverity,
    )
      ? (rawSev as ImprovementProposalSeverity)
      : 'minor';

    const issueEvidence =
      typeof o.issueEvidence === 'string' && o.issueEvidence.trim()
        ? o.issueEvidence.replace(/\s+/g, ' ').trim().slice(0, 240)
        : null;

    // Hard gate: when onlyMajorIssues is enabled, drop non-major/unsubstantiated proposals
    if (onlyMajorIssues) {
      if (severity !== 'critical' && severity !== 'major') continue;
      if (!issueEvidence || issueEvidence.length < 6) continue;
    }

    const titleKey = title.toLowerCase();
    if (existingSet.has(titleKey)) continue;
    existingSet.add(titleKey);

    const rawProj = String(o.projectName ?? o.project ?? '').trim();
    const matchedProj = knownProjects.find(
      (p) => p.name.toLowerCase() === rawProj.toLowerCase(),
    );
    const projectName = matchedProj
      ? matchedProj.name
      : rawProj.slice(0, 60) || '全プロジェクト';

    const rawCat = typeof o.category === 'string' ? o.category.trim() : '';
    const category: ImprovementProposalCategory = VALID_PROPOSAL_CATEGORIES.has(
      rawCat as ImprovementProposalCategory,
    )
      ? (rawCat as ImprovementProposalCategory)
      : 'reliability';

    const problem =
      String(o.problem ?? o.summary ?? '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 280) || `${projectName} で確認された重大な不具合・不整合を解消します。`;

    const memoryBasis = Array.isArray(o.memoryBasis)
      ? o.memoryBasis
          .map((m) => String(m ?? '').trim().slice(0, 140))
          .filter(Boolean)
          .slice(0, 4)
      : [];

    const rawOpts = Array.isArray(o.options) ? o.options : [];
    const options: ImprovementProposalOption[] = [];
    const seenLabels = new Set<string>();
    for (let idx = 0; idx < rawOpts.length; idx++) {
      const ro = rawOpts[idx];
      if (!ro || typeof ro !== 'object') continue;
      const roObj = ro as Record<string, unknown>;
      const label = String(roObj.label ?? roObj.title ?? '').trim().slice(0, 48);
      if (!label || seenLabels.has(label)) continue;
      seenLabels.add(label);
      const summary =
        String(roObj.summary ?? roObj.description ?? label).trim().slice(0, 220);
      const pros = String(roObj.pros ?? 'ユーザーの好み・運用方針に合致').trim().slice(0, 140);
      const cons = String(roObj.cons ?? '挙動の確認が必要').trim().slice(0, 140);
      const specInstruction =
        sanitizePromptForOrca(String(roObj.specInstruction ?? summary)).slice(0, 600) || summary;
      const optId =
        typeof roObj.id === 'string' && roObj.id.trim()
          ? roObj.id.trim().slice(0, 24)
          : `opt-${idx + 1}`;
      options.push({
        id: optId,
        label,
        summary,
        pros,
        cons,
        specInstruction,
      });
      if (options.length >= 3) break;
    }

    if (options.length < 2) {
      const baseSummary = options[0]?.summary || problem;
      if (options.length === 0) {
        options.push({
          id: 'opt-1',
          label: '最小限の変更で不具合を修正',
          summary: `${title} の原因箇所だけを最小限の変更で安全に修正する。`,
          pros: '既存挙動への影響を抑えて確実に直せる',
          cons: '周辺の見直しは含まない',
          specInstruction: `${projectName} にて確認された重大な問題「${title}」を最小限の変更で修正してください。${problem}`,
        });
      }
      options.push({
        id: 'opt-2',
        label: '再発防止・整合性まで含めて修正',
        summary: `${baseSummary} に加え、同じ不整合が再発しないように検証・状態同期まで整える。`,
        pros: '根本原因と再発をまとめて防げる',
        cons: '変更範囲がやや広い',
        specInstruction: `${projectName} にて確認された重大な問題「${title}」を、原因の整合性・再発防止まで含めて修正してください。${problem}`,
      });
    }

    out.push({
      projectName,
      title,
      category,
      severity,
      issueEvidence,
      problem,
      memoryBasis,
      options,
    });
    if (out.length >= 5) break;
  }

  return out;
}

// ---------------------------------------------------------------------------
// 3. Automatic Option Selection powered by Mem0
// ---------------------------------------------------------------------------

export interface AutoSelectOptionInput {
  mode: 'proposal' | 'orca_question';
  projectName: string;
  headline: string;
  contextSummary: string;
  actionKind?: HumanActionKind;
  options: Array<{
    id?: string;
    label: string;
    detail?: string;
    recommended?: boolean;
  }>;
  memoryContext?: string | null;
}

export function buildAutoSelectOptionSystemPrompt(): string {
  return [
    'あなたは「ユーザーの長期記憶 (Mem0) に基づいて、提示された選択肢の中からユーザー本人が選びそうな最適解を自動選択する代理意思決定アシスタント」です。',
    '',
    '【判断ルール】',
    '- ユーザーの好み・過去の意思決定パターン・環境前提 (Mem0) に最も整合する選択肢を 1 つ選んでください（`selectedIndex` は 0 始まりの整数）。',
    '- `reason` には「なぜこの選択肢を選んだか」を、Mem0 の記憶と結び付けて平易な日本語 1〜2 文で説明してください。',
    '- `memoryBasis` には判断の決め手になった Mem0 の記憶・傾向を 1〜3 個、短く引用してください。',
    '- **完了時ストップ ＆ 安全性ルール（特に `orca_question` モード）**:',
    '  - 物理デバイスの操作確認（「電源を入れた」「USBを繋いだ」「実機で試した」等）、本番データ削除、課金・外部アカウント操作が必要な場合は、必ず `"canAutoSelect": false`, `"completedNoAction": false` にしてください（自動で嘘の「完了しました」を送信しないこと）。',
    '  - **すでに作業や目的が完了しており、これ以上対応不要（例: 完了報告のあとの「他に何かありますか？」「追加の調整をしますか？」等に対し「特になし・完了」「そのまま完了」が最適）と判断した場合は、Orca へ返信して会話を再起動せず、必ず `"completedNoAction": true`, `"canAutoSelect": false` を返して何もしないでください。**',
    '  - 設計方針・UI・機能優先度・おすすめ案の選択・未完タスクの続行承認など、まだ作業を続ける必要がある判断であれば `"canAutoSelect": true`, `"completedNoAction": false` にして選んでください。',
    '- `proposal` モード（改善案の選択肢比較）では、必ず最善の 1 案を選び `"canAutoSelect": true`, `"completedNoAction": false` にしてください。',
    '',
    '【出力フォーマット】',
    '必ず以下のキーのみを含む単一の JSON オブジェクトで出力してください（前置き・解説不要）。',
    '{',
    '  "completedNoAction": true または false,',
    '  "canAutoSelect": true または false,',
    '  "selectedIndex": 0から選択肢数-1の整数,',
    '  "confidence": 0から100の整数,',
    '  "reason": "この判断をした理由（日本語1〜2文）",',
    '  "memoryBasis": ["根拠になったMem0の記憶や傾向1"],',
    '  "safetyNote": "canAutoSelectがfalseの場合のみ、人間確認が必要な理由または完了のため何もしない理由（trueなら空文字）"',
    '}',
  ].join('\n');
}

export function buildAutoSelectOptionUserPrompt(input: AutoSelectOptionInput): string {
  const optionLines = input.options.map((opt, idx) => {
    const rec = opt.recommended ? ' [推奨]' : '';
    const detail = opt.detail ? `\n    詳細: ${opt.detail.slice(0, 240)}` : '';
    return `[${idx}] ${opt.label}${rec}${detail}`;
  });

  const lines = [
    `モード: ${input.mode === 'proposal' ? '改善案の選択肢自動決定' : 'Orcaエージェント質問への自動回答選択'}`,
    `プロジェクト: ${input.projectName}`,
    input.actionKind ? `アクション種別: ${input.actionKind}` : '',
    `件名: ${input.headline}`,
    input.memoryContext?.trim() ? `\n${input.memoryContext.trim()}` : '',
    '',
    '## 状況・質問内容',
    input.contextSummary.slice(0, 1800),
    '',
    '## 選択肢一覧',
    ...optionLines,
    '',
    'Mem0 の記憶に照らして最適な選択肢を JSON で決定してください。',
  ].filter(Boolean);

  return lines.join('\n');
}

export function normalizeAutoOptionSelection(
  raw: Partial<AutoOptionSelectionResult> & Record<string, unknown>,
  input: AutoSelectOptionInput,
): AutoOptionSelectionResult {
  const count = input.options.length;
  const fallbackIdx = Math.max(
    0,
    input.options.findIndex((o) => o.recommended),
  );

  let selectedIndex =
    typeof raw.selectedIndex === 'number' && Number.isFinite(raw.selectedIndex)
      ? Math.round(raw.selectedIndex)
      : fallbackIdx;
  if (selectedIndex < 0 || selectedIndex >= count) {
    selectedIndex = fallbackIdx;
  }

  // Hard safety guard: never auto-send physical device_action replies
  const isPhysicalDeviceAction =
    input.mode === 'orca_question' && input.actionKind === 'device_action';
  const chosen = input.options[selectedIndex];
  // Completion stop guard: if already completed / chosen option is "done / nothing more", do NOT send a reply to Orca
  const completedNoAction =
    input.mode === 'orca_question' &&
    !isPhysicalDeviceAction &&
    (Boolean(raw.completedNoAction) || isNoActionCompletionOption(chosen?.label, chosen?.detail));

  const canAutoSelect =
    input.mode === 'proposal'
      ? true
      : isPhysicalDeviceAction || completedNoAction
        ? false
        : Boolean(raw.canAutoSelect);

  const rawConf =
    typeof raw.confidence === 'number' && Number.isFinite(raw.confidence)
      ? Math.round(raw.confidence)
      : canAutoSelect || completedNoAction
        ? 80
        : 45;
  const confidence = Math.max(0, Math.min(100, rawConf));

  const reason =
    typeof raw.reason === 'string' && raw.reason.trim()
      ? raw.reason.trim().slice(0, 260)
      : completedNoAction
        ? '作業はすでに完了しており追加対応不要と判断したため、これ以上何もせず終了しました。'
        : `過去の対話から蒸留した Mem0 の傾向に最も合致するため「${chosen?.label ?? '案1'}」を自動選択しました。`;

  const memoryBasis = Array.isArray(raw.memoryBasis)
    ? raw.memoryBasis
        .map((m) => String(m ?? '').trim().slice(0, 140))
        .filter(Boolean)
        .slice(0, 4)
    : [];

  const safetyNote = isPhysicalDeviceAction
    ? 'PC・実機デバイスの物理操作を含むため、自動送信せず確認待ちにしました。'
    : completedNoAction
      ? '完了と判断したため、Orca へ追加メッセージは送信せずそのまま終了しました。'
      : typeof raw.safetyNote === 'string' && raw.safetyNote.trim()
        ? raw.safetyNote.trim().slice(0, 180)
        : null;

  return {
    canAutoSelect,
    completedNoAction,
    selectedIndex,
    selectedOptionId: chosen?.id ?? null,
    reason,
    confidence,
    memoryBasis,
    safetyNote,
  };
}
