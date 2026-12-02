import {
  buildAutoSelectOptionSystemPrompt,
  buildAutoSelectOptionUserPrompt,
  buildAutoTestBugReportSystemPrompt,
  buildAutoTestBugReportUserPrompt,
  buildAutoTestJudgmentSystemPrompt,
  buildAutoTestJudgmentUserPrompt,
  buildDistillConversationsSystemPrompt,
  buildDistillConversationsUserPrompt,
  buildHumanActionAnalysisSystemPrompt,
  buildHumanActionAnalysisUserPrompt,
  buildImprovementProposalsSystemPrompt,
  buildImprovementProposalsUserPrompt,
  buildMemoUpdateSystemPrompt,
  buildMemoUpdateUserPrompt,
  buildSpecReviewSystemPrompt,
  buildSpecReviewUserPrompt,
  buildSpecSystemPrompt,
  buildSpecUserPrompt,
  buildTriageSystemPrompt,
  buildTriageUserPrompt,
  extractJsonObject,
  extractProposalNoIssueReason,
  hashMessageText,
  normalizeAutoOptionSelection,
  normalizeAutoTestEvaluation,
  normalizeAutoTestJudgment,
  normalizeDistilledFacts,
  normalizeHumanActionPlan,
  normalizeImprovementProposals,
  normalizeSpecDocument,
  normalizeSpecFeedback,
  normalizeTriageDecision,
  renderSpecMarkdown,
  type AppSettings,
  type AutoOptionSelectionResult,
  type AutoSelectOptionInput,
  type AutoTestBugEvalInput,
  type AutoTestEvaluation,
  type AutoTestJudgment,
  type AutoTestJudgmentInput,
  type DistillableConversation,
  type DistilledMemoryFact,
  type HumanActionAnalysisInput,
  type HumanActionPlan,
  type ImprovementProposalGenerationInput,
  type LlmModelInfo,
  type LlmTestResult,
  type NormalizedProposalDraft,
  type OrcaOverview,
  type ReviewEvidence,
  type SpecDocument,
  type SpecFeedback,
  type TriageDecision,
} from '@tododone/shared';
import { runProcess } from './exec.js';

function normalizeBaseUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  return trimmed || 'http://127.0.0.1:1234/v1';
}

function isLocalLmStudioUrl(baseUrl: string): boolean {
  try {
    const u = new URL(normalizeBaseUrl(baseUrl));
    return (u.hostname === '127.0.0.1' || u.hostname === 'localhost') && u.port === '1234';
  } catch {
    return false;
  }
}

function buildHeaders(apiKey: string): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (apiKey.trim()) {
    headers.Authorization = `Bearer ${apiKey.trim()}`;
  }
  return headers;
}

async function tryStartLmStudio(settings: Pick<AppSettings, 'llmBaseUrl' | 'autoStartLmStudio'>): Promise<boolean> {
  if (!settings.autoStartLmStudio || !isLocalLmStudioUrl(settings.llmBaseUrl)) {
    return false;
  }
  const res = await runProcess('lms', ['server', 'start'], { timeoutMs: 20_000 });
  return res.exitCode === 0;
}

async function fetchWithLmStudioAutoStart(
  settings: Pick<AppSettings, 'llmBaseUrl' | 'llmApiKey' | 'autoStartLmStudio'>,
  pathSuffix: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const url = `${normalizeBaseUrl(settings.llmBaseUrl)}${pathSuffix}`;
  const doFetch = async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, {
        ...init,
        headers: {
          ...buildHeaders(settings.llmApiKey),
          ...(init.headers as Record<string, string> | undefined),
        },
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  };

  try {
    return await doFetch();
  } catch (err) {
    const started = await tryStartLmStudio(settings);
    if (started) {
      await new Promise((r) => setTimeout(r, 1500));
      return await doFetch();
    }
    throw err;
  }
}

export async function listLlmModels(
  settings: Pick<AppSettings, 'llmBaseUrl' | 'llmApiKey' | 'autoStartLmStudio'>,
): Promise<LlmModelInfo[]> {
  const res = await fetchWithLmStudioAutoStart(settings, '/models', { method: 'GET' }, 12_000);
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`モデル一覧の取得に失敗しました (HTTP ${res.status}): ${body.slice(0, 200)}`);
  }
  const json = (await res.json()) as { data?: Array<{ id?: string; owned_by?: string }> };
  const list = Array.isArray(json.data) ? json.data : [];
  return list
    .filter((m) => typeof m.id === 'string' && m.id.trim().length > 0)
    .map((m) => ({
      id: m.id!.trim(),
      ownedBy: typeof m.owned_by === 'string' ? m.owned_by : undefined,
    }));
}

async function resolveModel(
  settings: Pick<AppSettings, 'llmBaseUrl' | 'llmApiKey' | 'llmModel' | 'autoStartLmStudio'>,
): Promise<string> {
  if (settings.llmModel.trim()) {
    return settings.llmModel.trim();
  }
  const models = await listLlmModels(settings);
  const preferred = models.find((m) => !m.id.toLowerCase().includes('embed')) ?? models[0];
  if (!preferred) {
    throw new Error(
      '利用可能なローカルLLMモデルが見つかりません。LM Studio / Ollama でモデルをロードするか、設定でモデル名を指定してください。',
    );
  }
  return preferred.id;
}

export interface HubLlmProxy {
  hubHttpBaseUrl: string;
  runnerToken: string;
}

export async function callLocalLlm(
  settings: Pick<
    AppSettings,
    'llmBaseUrl' | 'llmApiKey' | 'llmModel' | 'llmTemperature' | 'autoStartLmStudio' | 'llmExecutionNode'
  >,
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
  timeoutMs = 240_000,
  hubProxy?: HubLlmProxy,
): Promise<{ model: string; content: string }> {
  if (settings.llmExecutionNode === 'server' && hubProxy) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${hubProxy.hubHttpBaseUrl}/api/internal/llm/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${hubProxy.runnerToken}`,
        },
        body: JSON.stringify({ settings, messages }),
        signal: controller.signal,
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new Error(`Hub経由のローカルLLM呼び出しエラー (HTTP ${res.status}): ${body.slice(0, 300)}`);
      }
      return (await res.json()) as { model: string; content: string };
    } finally {
      clearTimeout(timer);
    }
  }

  const model = await resolveModel(settings);
  const res = await fetchWithLmStudioAutoStart(
    settings,
    '/chat/completions',
    {
      method: 'POST',
      body: JSON.stringify({
        model,
        messages,
        temperature: settings.llmTemperature ?? 0.3,
        stream: false,
      }),
    },
    timeoutMs,
  );
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`ローカルLLM応答エラー (HTTP ${res.status}): ${body.slice(0, 300)}`);
  }
  const json = (await res.json()) as {
    choices?: Array<{ message?: { content?: string | null } }>;
  };
  const content = json.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) {
    throw new Error('ローカルLLMから空の応答が返されました。');
  }
  return { model, content };
}

export async function testLlmFromRunner(settings: AppSettings): Promise<LlmTestResult> {
  const started = Date.now();
  const baseUrl = normalizeBaseUrl(settings.llmBaseUrl);
  try {
    const { model, content } = await callLocalLlm(
      { ...settings, llmExecutionNode: 'runner' },
      [
        { role: 'system', content: '短く日本語で応答してください。' },
        { role: 'user', content: '疎通テストです。「接続OK」とだけ返してください。' },
      ],
      40_000,
    );
    return {
      ok: true,
      node: 'runner',
      baseUrl,
      model,
      latencyMs: Date.now() - started,
      replyPreview: content.replace(/<think>[\s\S]*?<\/think>/gi, '').trim().slice(0, 120),
    };
  } catch (err) {
    return {
      ok: false,
      node: 'runner',
      baseUrl,
      model: settings.llmModel || '(auto)',
      latencyMs: Date.now() - started,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function generateSpecWithLocalLlm(
  settings: AppSettings,
  title: string,
  memo: string,
  hubProxy?: HubLlmProxy,
  memoryContext?: string | null,
): Promise<{ spec: SpecDocument; markdown: string; model: string }> {
  const { model, content } = await callLocalLlm(
    settings,
    [
      { role: 'system', content: buildSpecSystemPrompt() },
      { role: 'user', content: buildSpecUserPrompt(title, memo, memoryContext) },
    ],
    240_000,
    hubProxy,
  );
  const parsed = extractJsonObject<Partial<SpecDocument>>(content);
  const spec = normalizeSpecDocument(parsed, title, memo);
  const markdown = renderSpecMarkdown(spec, memo);
  return { spec, markdown, model };
}

export async function evaluateSpecWithLocalLlm(
  settings: AppSettings,
  spec: SpecDocument,
  evidence: ReviewEvidence,
  hubProxy?: HubLlmProxy,
  memoryContext?: string | null,
): Promise<{ feedback: SpecFeedback; model: string }> {
  const { model, content } = await callLocalLlm(
    settings,
    [
      { role: 'system', content: buildSpecReviewSystemPrompt() },
      { role: 'user', content: buildSpecReviewUserPrompt(spec, evidence, memoryContext) },
    ],
    240_000,
    hubProxy,
  );
  const parsed = extractJsonObject<Partial<SpecFeedback>>(content);
  const feedback = normalizeSpecFeedback(parsed, spec, evidence.testReport.overallPassed);
  return { feedback, model };
}

export async function triageMemoWithLocalLlm(
  settings: AppSettings,
  title: string,
  memo: string,
  overview: OrcaOverview,
  hubProxy?: HubLlmProxy,
): Promise<{ decision: TriageDecision; model: string }> {
  const { model, content } = await callLocalLlm(
    settings,
    [
      { role: 'system', content: buildTriageSystemPrompt() },
      { role: 'user', content: buildTriageUserPrompt(title, memo, overview) },
    ],
    180_000,
    hubProxy,
  );
  const parsed = extractJsonObject<Partial<TriageDecision>>(content);
  const decision = normalizeTriageDecision(parsed, overview, memo);
  return { decision, model };
}

export async function extractMemoUpdateFeedbackWithLocalLlm(
  settings: AppSettings,
  title: string,
  previousMemo: string,
  updatedMemo: string,
  hubProxy?: HubLlmProxy,
  memoryContext?: string | null,
): Promise<{ hasActionableChange: boolean; summary: string; specFeedback: string; model: string }> {
  const { model, content } = await callLocalLlm(
    settings,
    [
      { role: 'system', content: buildMemoUpdateSystemPrompt() },
      { role: 'user', content: buildMemoUpdateUserPrompt(title, previousMemo, updatedMemo, memoryContext) },
    ],
    180_000,
    hubProxy,
  );
  const parsed = extractJsonObject<{
    hasActionableChange?: boolean;
    summary?: string;
    specFeedback?: string;
  }>(content);
  const specFeedback = (parsed.specFeedback ?? '').trim() || updatedMemo.trim();
  const hasActionableChange = parsed.hasActionableChange !== false && specFeedback.length > 0;
  return {
    hasActionableChange,
    summary: (parsed.summary ?? '').trim() || 'メモの追記内容を反映します。',
    specFeedback,
    model,
  };
}

export async function analyzeHumanActionWithLocalLlm(
  settings: AppSettings,
  input: HumanActionAnalysisInput & { messageHash?: string },
  hubProxy?: HubLlmProxy,
): Promise<{ plan: HumanActionPlan; model: string }> {
  const hash = input.messageHash || hashMessageText(input.assistantMessage);
  const { model, content } = await callLocalLlm(
    { ...settings, llmTemperature: Math.min(settings.llmTemperature ?? 0.3, 0.25) },
    [
      { role: 'system', content: buildHumanActionAnalysisSystemPrompt() },
      { role: 'user', content: buildHumanActionAnalysisUserPrompt(input) },
    ],
    90_000,
    hubProxy,
  );
  const parsed = extractJsonObject<Partial<HumanActionPlan> & Record<string, unknown>>(content);
  const plan = normalizeHumanActionPlan(parsed, hash, input.assistantMessage, model, 'llm');
  return { plan, model };
}

export async function judgeAutoTestWithLocalLlm(
  settings: AppSettings,
  input: AutoTestJudgmentInput,
  hubProxy?: HubLlmProxy,
): Promise<{ judgment: AutoTestJudgment; model: string }> {
  const { model, content } = await callLocalLlm(
    { ...settings, llmTemperature: Math.min(settings.llmTemperature ?? 0.3, 0.2) },
    [
      { role: 'system', content: buildAutoTestJudgmentSystemPrompt() },
      { role: 'user', content: buildAutoTestJudgmentUserPrompt(input) },
    ],
    120_000,
    hubProxy,
  );
  const parsed = extractJsonObject<Partial<AutoTestJudgment> & Record<string, unknown>>(content);
  const judgment = normalizeAutoTestJudgment(parsed, input.testability);
  return { judgment, model };
}

export async function evaluateAutoTestWithLocalLlm(
  settings: AppSettings,
  input: AutoTestBugEvalInput,
  hubProxy?: HubLlmProxy,
): Promise<{ evaluation: AutoTestEvaluation; model: string }> {
  const { model, content } = await callLocalLlm(
    { ...settings, llmTemperature: Math.min(settings.llmTemperature ?? 0.3, 0.2) },
    [
      { role: 'system', content: buildAutoTestBugReportSystemPrompt() },
      { role: 'user', content: buildAutoTestBugReportUserPrompt(input) },
    ],
    150_000,
    hubProxy,
  );
  const parsed = extractJsonObject<Partial<AutoTestEvaluation> & Record<string, unknown>>(content);
  const evaluation = normalizeAutoTestEvaluation(parsed, input.testReport);
  return { evaluation, model };
}

export async function distillConversationsWithLocalLlm(
  settings: AppSettings,
  conversations: DistillableConversation[],
  hubProxy?: HubLlmProxy,
): Promise<{ facts: DistilledMemoryFact[]; model: string }> {
  const { model, content } = await callLocalLlm(
    { ...settings, llmTemperature: Math.min(settings.llmTemperature ?? 0.3, 0.2) },
    [
      { role: 'system', content: buildDistillConversationsSystemPrompt() },
      { role: 'user', content: buildDistillConversationsUserPrompt(conversations) },
    ],
    180_000,
    hubProxy,
  );
  const parsed = extractJsonObject<{ facts?: unknown } & Record<string, unknown>>(content);
  const fallbackProj = conversations.length === 1 ? conversations[0].project : '全プロジェクト共通';
  const facts = normalizeDistilledFacts(parsed, fallbackProj);
  return { facts, model };
}

export async function generateProposalsWithLocalLlm(
  settings: AppSettings,
  input: ImprovementProposalGenerationInput,
  hubProxy?: HubLlmProxy,
): Promise<{ proposals: NormalizedProposalDraft[]; noIssueReason: string | null; model: string }> {
  const onlyMajorIssues = input.onlyMajorIssues !== false;
  const { model, content } = await callLocalLlm(
    { ...settings, llmTemperature: Math.min(settings.llmTemperature ?? 0.3, onlyMajorIssues ? 0.2 : 0.35) },
    [
      { role: 'system', content: buildImprovementProposalsSystemPrompt(onlyMajorIssues) },
      { role: 'user', content: buildImprovementProposalsUserPrompt({ ...input, onlyMajorIssues }) },
    ],
    180_000,
    hubProxy,
  );
  const parsed = extractJsonObject<
    { proposals?: unknown; noIssueReason?: unknown } & Record<string, unknown>
  >(content);
  const proposals = normalizeImprovementProposals(parsed, input.overview, input.existingTitles, {
    onlyMajorIssues,
  });
  const noIssueReason = extractProposalNoIssueReason(parsed);
  return { proposals, noIssueReason, model };
}

export async function selectOptionWithLocalLlm(
  settings: AppSettings,
  input: AutoSelectOptionInput,
  hubProxy?: HubLlmProxy,
): Promise<{ selection: AutoOptionSelectionResult; model: string }> {
  const { model, content } = await callLocalLlm(
    { ...settings, llmTemperature: Math.min(settings.llmTemperature ?? 0.3, 0.2) },
    [
      { role: 'system', content: buildAutoSelectOptionSystemPrompt() },
      { role: 'user', content: buildAutoSelectOptionUserPrompt(input) },
    ],
    120_000,
    hubProxy,
  );
  const parsed = extractJsonObject<Partial<AutoOptionSelectionResult> & Record<string, unknown>>(
    content,
  );
  const selection = normalizeAutoOptionSelection(parsed, input);
  return { selection, model };
}
