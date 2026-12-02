import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  hashMessageText,
  type DistillableConversation,
  type DistillableConversationSource,
  type DistillableConversationTurn,
  type OrcaOverview,
} from '@tododone/shared';
import { getOrcaOverview, readOrcaSessionTranscript } from './orca.js';

export interface ScanConversationsOptions {
  antigravityCliBrainDir?: string;
  antigravityIdeBrainDir?: string;
  maxConversations?: number;
  maxTurnsPerConversation?: number;
  includeOrca?: boolean;
  orcaOverview?: OrcaOverview | null;
}

interface RawTranscriptLine {
  source?: string;
  type?: string;
  content?: unknown;
  created_at?: string;
  tool_calls?: unknown[];
}

function cleanUserText(raw: unknown): string {
  const str = typeof raw === 'string' ? raw : '';
  if (!str.trim()) return '';
  const reqMatch = str.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i);
  let body = reqMatch ? reqMatch[1] : str;
  body = body
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, '')
    .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/gi, '')
    .replace(/\[Request interrupted by user\]/gi, '')
    .replace(/\r\n/g, '\n')
    .trim();
  return body;
}

function cleanAssistantText(raw: unknown): string {
  const str = typeof raw === 'string' ? raw : '';
  if (!str.trim()) return '';
  return str
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/\[([^\]]+)\]\(file:\/\/\/[^)]+\)/g, '$1')
    .replace(/```[\s\S]*?```/g, '[コード省略]')
    .replace(/\r\n/g, '\n')
    .trim();
}

function isTrivialUserTurn(text: string): boolean {
  const compact = text.replace(/[\s。、？！?!.]+/g, '');
  if (compact.length <= 2) return true;
  if (/^(できた|おわり|完了|ありがとう|了解|ok|yes|はい|おねがい|お願い)$/i.test(compact)) {
    return true;
  }
  return false;
}

function inferProjectFromRawContent(
  rawText: string,
  knownProjectNames: string[],
): string | null {
  // 1. Look for complete D:\AI\Projects\<name>\ or D:/AI/Projects/<name>/ paths (must be terminated by slash/space/quote)
  const pathRegex = /[A-Za-z]:[\\/]AI[\\/]Projects[\\/](?:Engine[\\/])?([A-Za-z0-9._-]{3,})(?=[\\/"'`\s)\]}]|$)/gi;
  for (const m of rawText.matchAll(pathRegex)) {
    const candidate = m[1];
    if (!candidate) continue;
    const known = knownProjectNames.find((n) => n.toLowerCase() === candidate.toLowerCase());
    if (known) return known;
    // Ignore obvious truncated words when not followed by a path separator in rawText
    const endIdx = (m.index ?? 0) + m[0].length;
    const nextChar = rawText[endIdx] ?? '';
    if (nextChar === '\\' || nextChar === '/' || candidate.length >= 5) {
      return candidate;
    }
  }

  // 2. Match known Orca project names explicitly mentioned in user turns
  const lower = rawText.toLowerCase();
  for (const name of knownProjectNames) {
    if (!name || name === '~' || name.length < 3) continue;
    if (lower.includes(name.toLowerCase())) {
      return name;
    }
  }

  // 3. Domain-specific project hints observed in workspace
  if (/lecture-cf|定期考査|講義|予測問題|kaisei/i.test(rawText)) return 'lecture-cf-web';
  if (/tello|ドローン|aruco/i.test(rawText)) return 'tello-custom';
  if (/ninfer|v100|radeon|電力制限|llm-control|llm-gateway/i.test(rawText)) return 'ninfer-v100xN';
  if (/shifter/i.test(rawText)) return 'shifter';
  if (/tododone|todoo|mem0/i.test(rawText)) return 'ToDoDone';
  if (/postscript|p2pp/i.test(rawText)) return 'P2PP';
  if (/meltype|かな漢字|英数字/i.test(rawText)) return 'Meltype';
  if (/microduck|sg90|アヒル/i.test(rawText)) return 'microduck-sg90-3d-print';
  if (/ipad.*ノート|ipad-note/i.test(rawText)) return 'ipad-note-successor';
  if (/3dscanner|3dスキャン/i.test(rawText)) return '3Dscanner';
  if (/ステータスバー|macui/i.test(rawText)) return 'macui';
  if (/slm|重み生成|bf16|block memorization|bhn-16|lfm3|再構成モデル/i.test(rawText)) {
    return 'SLM重み生成研究';
  }
  return null;
}

function normalizeFingerprintKey(text: string): string {
  return text
    .replace(/[…\s。、？！?!.`'"()（）[\]「」]+/g, '')
    .toLowerCase()
    .slice(0, 28);
}

export function parseAntigravityTranscriptFile(
  filePath: string,
  conversationId: string,
  source: DistillableConversationSource,
  knownProjectNames: string[],
  orcaProjectByPromptKey: Map<string, string>,
  maxTurns = 24,
): DistillableConversation | null {
  let raw: string;
  try {
    raw = fs.readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }

  const lines = raw.split(/\r?\n/);
  const turns: DistillableConversationTurn[] = [];
  let pendingAssistant: DistillableConversationTurn | null = null;
  let lastTimestamp: string | null = null;
  let pathHints = '';

  const flushAssistant = () => {
    if (pendingAssistant) {
      turns.push(pendingAssistant);
      pendingAssistant = null;
    }
  };

  for (const line of lines) {
    if (!line || line[0] !== '{') continue;
    let obj: RawTranscriptLine;
    try {
      obj = JSON.parse(line) as RawTranscriptLine;
    } catch {
      continue;
    }

    if (typeof obj.created_at === 'string' && obj.created_at) {
      lastTimestamp = obj.created_at;
    }

    if (obj.type === 'USER_INPUT' || obj.source === 'USER' || obj.source === 'USER_EXPLICIT') {
      const cleaned = cleanUserText(obj.content);
      if (!cleaned) continue;
      // Ignore auto-generated orchestration status dumps unless they contain real user instructions
      if (cleaned.startsWith('──── From: ORCA_SESSION_ID:')) continue;
      flushAssistant();
      turns.push({
        role: 'user',
        text: cleaned.slice(0, 1200),
        timestamp: obj.created_at ?? null,
      });
      continue;
    }

    if (
      obj.source === 'MODEL' &&
      obj.type === 'PLANNER_RESPONSE' &&
      typeof obj.content === 'string' &&
      obj.content.trim()
    ) {
      const cleaned = cleanAssistantText(obj.content);
      if (cleaned.length >= 12) {
        // Keep the latest assistant text for this user turn so intermediate narration collapses cleanly
        pendingAssistant = {
          role: 'assistant',
          text: cleaned.slice(0, 700),
          timestamp: obj.created_at ?? null,
        };
      }
      continue;
    }

    // Grab lightweight path clues from early tool output without loading huge content
    if (pathHints.length < 1500 && typeof obj.content === 'string' && obj.content.includes('Projects')) {
      pathHints += ' ' + obj.content.slice(0, 400);
    }
  }
  flushAssistant();

  const userTurns = turns.filter((t) => t.role === 'user');
  if (userTurns.length === 0) return null;

  const meaningfulUserTurns = userTurns.filter((t) => !isTrivialUserTurn(t.text));
  if (meaningfulUserTurns.length === 0) return null;

  const firstPrompt = meaningfulUserTurns[0].text;
  const promptKey = normalizeFingerprintKey(firstPrompt);
  const orcaMatchedProject = orcaProjectByPromptKey.get(promptKey) ?? null;

  const combinedForInference = [
    firstPrompt,
    meaningfulUserTurns.slice(0, 4).map((t) => t.text).join(' '),
    pathHints,
  ].join('\n');

  const project =
    orcaMatchedProject ||
    inferProjectFromRawContent(combinedForInference, knownProjectNames) ||
    '全プロジェクト共通';

  const trimmedTurns = turns.length > maxTurns ? turns.slice(-maxTurns) : turns;
  const stat = fs.statSync(filePath);
  const updatedAt = lastTimestamp || stat.mtime.toISOString();
  const contentHash = hashMessageText(
    trimmedTurns.map((t) => `${t.role}:${t.text.slice(0, 200)}`).join('\n'),
  );

  return {
    id: `${source === 'antigravity_cli' ? 'ag-cli' : 'ag-ide'}:${conversationId}`,
    source,
    project,
    title: firstPrompt.replace(/\s+/g, ' ').slice(0, 96),
    updatedAt,
    contentHash,
    turnCount: turns.length,
    turns: trimmedTurns,
  };
}

function scanAntigravityBrainDir(
  brainDir: string,
  source: DistillableConversationSource,
  knownProjectNames: string[],
  orcaProjectByPromptKey: Map<string, string>,
  maxTurns: number,
): DistillableConversation[] {
  if (!brainDir || !fs.existsSync(brainDir)) return [];
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(brainDir, { withFileTypes: true });
  } catch {
    return [];
  }

  const out: DistillableConversation[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const transcriptPath = path.join(
      brainDir,
      entry.name,
      '.system_generated',
      'logs',
      'transcript.jsonl',
    );
    if (!fs.existsSync(transcriptPath)) continue;
    const parsed = parseAntigravityTranscriptFile(
      transcriptPath,
      entry.name,
      source,
      knownProjectNames,
      orcaProjectByPromptKey,
      maxTurns,
    );
    if (parsed) out.push(parsed);
  }
  return out;
}

export async function scanLocalConversations(
  options: ScanConversationsOptions = {},
): Promise<DistillableConversation[]> {
  const home = os.homedir();
  const cliDir =
    options.antigravityCliBrainDir ??
    path.join(home, '.gemini', 'antigravity-cli', 'brain');
  const ideDir =
    options.antigravityIdeBrainDir ??
    path.join(home, '.gemini', 'antigravity', 'brain');
  const maxConversations = Math.max(1, Math.min(120, options.maxConversations ?? 80));
  const maxTurns = Math.max(4, Math.min(40, options.maxTurnsPerConversation ?? 20));
  const includeOrca = options.includeOrca !== false;

  let overview: OrcaOverview | null = options.orcaOverview ?? null;
  if (includeOrca && !overview) {
    overview = await getOrcaOverview().catch(() => null);
  }

  const knownProjectNames: string[] = [];
  const orcaProjectByPromptKey = new Map<string, string>();
  if (overview) {
    for (const proj of overview.projects) {
      if (proj.name && proj.name !== '~') {
        knownProjectNames.push(proj.name);
      }
      for (const wt of proj.worktrees) {
        for (const ag of wt.agents) {
          const hint = ag.title || ag.lastPrompt || '';
          const key = normalizeFingerprintKey(hint);
          if (key.length >= 10 && proj.name && proj.name !== '~') {
            orcaProjectByPromptKey.set(key, proj.name);
          }
        }
      }
    }
  }

  const cliConvs = scanAntigravityBrainDir(
    cliDir,
    'antigravity_cli',
    knownProjectNames,
    orcaProjectByPromptKey,
    maxTurns,
  );
  const ideConvs = scanAntigravityBrainDir(
    ideDir,
    'antigravity_ide',
    knownProjectNames,
    orcaProjectByPromptKey,
    maxTurns,
  );

  // Deduplicate by normalized first prompt, keeping the richer transcript
  const deduped = new Map<string, DistillableConversation>();
  const register = (conv: DistillableConversation) => {
    const firstUser = conv.turns.find((t) => t.role === 'user')?.text ?? conv.title;
    const key = normalizeFingerprintKey(firstUser);
    const dedupeKey = key.length >= 14 ? key : conv.id;
    const prev = deduped.get(dedupeKey);
    if (!prev || conv.turnCount > prev.turnCount) {
      deduped.set(dedupeKey, conv);
    }
  };

  for (const c of cliConvs) register(c);
  for (const c of ideConvs) register(c);

  // Also capture Orca sessions not already represented by Antigravity CLI transcripts (e.g. Claude / Codex / archived)
  if (includeOrca && overview) {
    const orcaAgents = overview.projects.flatMap((p) =>
      p.worktrees.flatMap((w) =>
        w.agents.map((a) => ({ project: p.name === '~' ? '全プロジェクト共通' : p.name, agent: a })),
      ),
    );
    for (const { project, agent } of orcaAgents) {
      const hint = agent.title || agent.lastPrompt || '';
      const key = normalizeFingerprintKey(hint);
      if (key.length >= 14 && deduped.has(key)) {
        // Already captured with full Antigravity transcript; enrich project name if generic
        const existing = deduped.get(key)!;
        if (existing.project === '全プロジェクト共通' && project !== '全プロジェクト共通') {
          existing.project = project;
        }
        continue;
      }

      try {
        const tr = await readOrcaSessionTranscript(agent.orcaSessionId, maxTurns);
        const turns: DistillableConversationTurn[] = [];
        for (const e of tr.entries) {
          if (e.kind !== 'message' || !e.text?.trim()) continue;
          if (e.role === 'user') {
            const cleaned = cleanUserText(e.text);
            if (cleaned && !isTrivialUserTurn(cleaned)) {
              turns.push({ role: 'user', text: cleaned.slice(0, 1200) });
            }
          } else if (e.role === 'assistant') {
            const cleaned = cleanAssistantText(e.text);
            if (cleaned.length >= 12) {
              turns.push({ role: 'assistant', text: cleaned.slice(0, 700) });
            }
          }
        }
        if (turns.some((t) => t.role === 'user')) {
          const updatedAt = agent.updatedAt
            ? new Date(agent.updatedAt).toISOString()
            : new Date().toISOString();
          register({
            id: `orca:${agent.orcaSessionId}`,
            source: 'orca',
            project,
            title: (agent.title || turns[0].text).replace(/\s+/g, ' ').slice(0, 96),
            updatedAt,
            contentHash: hashMessageText(
              turns.map((t) => `${t.role}:${t.text.slice(0, 200)}`).join('\n'),
            ),
            turnCount: turns.length,
            turns: turns.slice(-maxTurns),
          });
        }
      } catch {
        // Ignore unreadable Orca session
      }
    }
  }

  const all = [...deduped.values()];
  all.sort((a, b) => Date.parse(b.updatedAt || '') - Date.parse(a.updatedAt || ''));
  return all.slice(0, maxConversations);
}
