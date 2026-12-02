import fs from 'node:fs';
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
  buildSpecSystemPrompt,
  buildSpecUserPrompt,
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
  type SpecDocument,
} from '@tododone/shared';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export function normalizeBaseUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  return trimmed || 'http://127.0.0.1:1234/v1';
}

function resolveEffectiveApiKey(
  settings: Pick<AppSettings, 'llmBaseUrl' | 'llmApiKey'>,
): string {
  const explicit = settings.llmApiKey?.trim();
  if (explicit) return explicit;
  // Auto-use local llm-gateway primary key on intel-server when targeting localhost:8083
  try {
    const u = new URL(normalizeBaseUrl(settings.llmBaseUrl));
    const isLocalGateway =
      (u.hostname === '127.0.0.1' || u.hostname === 'localhost') && u.port === '8083';
    const keyPath = process.env.LLM_GATEWAY_KEY_PATH || '/etc/llm-gateway/primary_key';
    if (isLocalGateway && fs.existsSync(keyPath)) {
      return fs.readFileSync(keyPath, 'utf8').trim();
    }
  } catch {
    // ignore
  }
  return '';
}

function buildHeaders(settings: Pick<AppSettings, 'llmBaseUrl' | 'llmApiKey'>): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const key = resolveEffectiveApiKey(settings);
  if (key) {
    headers.Authorization = `Bearer ${key}`;
  }
  return headers;
}

export async function listLlmModels(
  settings: Pick<AppSettings, 'llmBaseUrl' | 'llmApiKey'>,
  timeoutMs = 15_000,
): Promise<LlmModelInfo[]> {
  const url = `${normalizeBaseUrl(settings.llmBaseUrl)}/models`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: buildHeaders(settings),
      signal: controller.signal,
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status}: ${body.slice(0, 200)}`);
    }
    const json = (await res.json()) as { data?: Array<{ id?: string; owned_by?: string }> };
    const list = Array.isArray(json.data) ? json.data : [];
    return list
      .filter((m) => typeof m.id === 'string' && m.id.trim().length > 0)
      .map((m) => ({
        id: m.id!.trim(),
        ownedBy: typeof m.owned_by === 'string' ? m.owned_by : undefined,
      }));
  } finally {
    clearTimeout(timer);
  }
}

export async function resolveModelName(
  settings: Pick<AppSettings, 'llmBaseUrl' | 'llmApiKey' | 'llmModel'>,
): Promise<string> {
  if (settings.llmModel.trim()) {
    return settings.llmModel.trim();
  }
  const models = await listLlmModels(settings);
  const preferred = models.find((m) => !m.id.toLowerCase().includes('embed')) ?? models[0];
  if (!preferred) {
    throw new Error('利用可能なモデルが見つかりませんでした。モデル名を設定するかローカルLLMにモデルをロードしてください。');
  }
  return preferred.id;
}

export async function callLlmChat(
  settings: Pick<AppSettings, 'llmBaseUrl' | 'llmApiKey' | 'llmModel' | 'llmTemperature'>,
  messages: ChatMessage[],
  timeoutMs = 180_000,
): Promise<{ model: string; content: string }> {
  const model = await resolveModelName(settings);
  const url = `${normalizeBaseUrl(settings.llmBaseUrl)}/chat/completions`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: buildHeaders(settings),
      body: JSON.stringify({
        model,
        messages,
        temperature: settings.llmTemperature ?? 0.3,
        stream: false,
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`LLM API エラー (HTTP ${res.status}): ${body.slice(0, 300)}`);
    }
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string | null } }>;
    };
    const content = json.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim()) {
      throw new Error('ローカルLLMから空の応答が返りました。');
    }
    return { model, content };
  } finally {
    clearTimeout(timer);
  }
}

export async function testLlmConnection(
  settings: Pick<AppSettings, 'llmBaseUrl' | 'llmApiKey' | 'llmModel' | 'llmTemperature'>,
  node: 'server' | 'runner',
): Promise<LlmTestResult> {
  const started = Date.now();
  const baseUrl = normalizeBaseUrl(settings.llmBaseUrl);
  try {
    const { model, content } = await callLlmChat(
      settings,
      [
        { role: 'system', content: '短く日本語で応答してください。' },
        { role: 'user', content: '疎通テストです。「接続OK」とだけ返してください。' },
      ],
      180_000,
    );
    return {
      ok: true,
      node,
      baseUrl,
      model,
      latencyMs: Date.now() - started,
      replyPreview: content.replace(/<think>[\s\S]*?<\/think>/gi, '').trim().slice(0, 120),
    };
  } catch (err) {
    return {
      ok: false,
      node,
      baseUrl,
      model: settings.llmModel || '(auto)',
      latencyMs: Date.now() - started,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function generateSpecViaServer(
  settings: AppSettings,
  title: string,
  memo: string,
  memoryContext?: string | null,
): Promise<{ spec: SpecDocument; markdown: string; model: string }> {
  const { model, content } = await callLlmChat(settings, [
    { role: 'system', content: buildSpecSystemPrompt() },
    { role: 'user', content: buildSpecUserPrompt(title, memo, memoryContext) },
  ]);
  const parsed = extractJsonObject<Partial<SpecDocument>>(content);
  const spec = normalizeSpecDocument(parsed, title, memo);
  const markdown = renderSpecMarkdown(spec, memo);
  return { spec, markdown, model };
}

export async function analyzeHumanActionViaServer(
  settings: AppSettings,
  input: HumanActionAnalysisInput & { messageHash?: string },
): Promise<{ plan: HumanActionPlan; model: string }> {
  const hash = input.messageHash || hashMessageText(input.assistantMessage);
  const { model, content } = await callLlmChat(
    { ...settings, llmTemperature: Math.min(settings.llmTemperature ?? 0.3, 0.25) },
    [
      { role: 'system', content: buildHumanActionAnalysisSystemPrompt() },
      { role: 'user', content: buildHumanActionAnalysisUserPrompt(input) },
    ],
    180_000,
  );
  const parsed = extractJsonObject<Partial<HumanActionPlan> & Record<string, unknown>>(content);
  const plan = normalizeHumanActionPlan(parsed, hash, input.assistantMessage, model, 'llm');
  return { plan, model };
}

export async function judgeAutoTestViaServer(
  settings: AppSettings,
  input: AutoTestJudgmentInput,
): Promise<{ judgment: AutoTestJudgment; model: string }> {
  const { model, content } = await callLlmChat(
    { ...settings, llmTemperature: Math.min(settings.llmTemperature ?? 0.3, 0.2) },
    [
      { role: 'system', content: buildAutoTestJudgmentSystemPrompt() },
      { role: 'user', content: buildAutoTestJudgmentUserPrompt(input) },
    ],
    180_000,
  );
  const parsed = extractJsonObject<Partial<AutoTestJudgment> & Record<string, unknown>>(content);
  const judgment = normalizeAutoTestJudgment(parsed, input.testability);
  return { judgment, model };
}

export async function evaluateAutoTestViaServer(
  settings: AppSettings,
  input: AutoTestBugEvalInput,
): Promise<{ evaluation: AutoTestEvaluation; model: string }> {
  const { model, content } = await callLlmChat(
    { ...settings, llmTemperature: Math.min(settings.llmTemperature ?? 0.3, 0.2) },
    [
      { role: 'system', content: buildAutoTestBugReportSystemPrompt() },
      { role: 'user', content: buildAutoTestBugReportUserPrompt(input) },
    ],
    75_000,
  );
  const parsed = extractJsonObject<Partial<AutoTestEvaluation> & Record<string, unknown>>(content);
  const evaluation = normalizeAutoTestEvaluation(parsed, input.testReport);
  return { evaluation, model };
}

export async function distillConversationsViaServer(
  settings: AppSettings,
  conversations: DistillableConversation[],
): Promise<{ facts: DistilledMemoryFact[]; model: string }> {
  const { model, content } = await callLlmChat(
    { ...settings, llmTemperature: Math.min(settings.llmTemperature ?? 0.3, 0.2) },
    [
      { role: 'system', content: buildDistillConversationsSystemPrompt() },
      { role: 'user', content: buildDistillConversationsUserPrompt(conversations) },
    ],
    180_000,
  );
  const parsed = extractJsonObject<{ facts?: unknown } & Record<string, unknown>>(content);
  const fallbackProj = conversations.length === 1 ? conversations[0].project : '全プロジェクト共通';
  const facts = normalizeDistilledFacts(parsed, fallbackProj);
  return { facts, model };
}

export async function generateProposalsViaServer(
  settings: AppSettings,
  input: ImprovementProposalGenerationInput,
): Promise<{ proposals: NormalizedProposalDraft[]; noIssueReason: string | null; model: string }> {
  const onlyMajorIssues = input.onlyMajorIssues !== false;
  const { model, content } = await callLlmChat(
    { ...settings, llmTemperature: Math.min(settings.llmTemperature ?? 0.3, onlyMajorIssues ? 0.2 : 0.35) },
    [
      { role: 'system', content: buildImprovementProposalsSystemPrompt(onlyMajorIssues) },
      { role: 'user', content: buildImprovementProposalsUserPrompt({ ...input, onlyMajorIssues }) },
    ],
    240_000,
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

export async function selectOptionViaServer(
  settings: AppSettings,
  input: AutoSelectOptionInput,
): Promise<{ selection: AutoOptionSelectionResult; model: string }> {
  const { model, content } = await callLlmChat(
    { ...settings, llmTemperature: Math.min(settings.llmTemperature ?? 0.3, 0.2) },
    [
      { role: 'system', content: buildAutoSelectOptionSystemPrompt() },
      { role: 'user', content: buildAutoSelectOptionUserPrompt(input) },
    ],
    120_000,
  );
  const parsed = extractJsonObject<Partial<AutoOptionSelectionResult> & Record<string, unknown>>(
    content,
  );
  const selection = normalizeAutoOptionSelection(parsed, input);
  return { selection, model };
}
