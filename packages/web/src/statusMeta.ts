import type { TaskStatus } from '@tododone/shared';

export interface StatusDisplay {
  label: string;
  code: string;
  tone: 'neutral' | 'live' | 'alert' | 'done' | 'danger';
  active: boolean;
  stepIndex: number;
}

export const STATUS_META: Record<TaskStatus, StatusDisplay> = {
  draft: {
    label: 'メモ',
    code: 'MEMO',
    tone: 'neutral',
    active: false,
    stepIndex: 0,
  },
  memo_only: {
    label: 'メモ',
    code: 'NOTE',
    tone: 'neutral',
    active: false,
    stepIndex: 0,
  },
  queued: {
    label: '待機中',
    code: 'QUEUE',
    tone: 'live',
    active: true,
    stepIndex: 0,
  },
  triaging: {
    label: 'プロジェクト判定中',
    code: 'ROUTE',
    tone: 'live',
    active: true,
    stepIndex: 1,
  },
  specifying: {
    label: '仕様を作成中',
    code: 'SPEC',
    tone: 'live',
    active: true,
    stepIndex: 1,
  },
  scaffolding: {
    label: 'リポジトリ作成中',
    code: 'REPO',
    tone: 'live',
    active: true,
    stepIndex: 2,
  },
  building: {
    label: 'Orcaで制作中',
    code: 'BUILD',
    tone: 'live',
    active: true,
    stepIndex: 3,
  },
  testing: {
    label: '自動テスト中',
    code: 'TEST',
    tone: 'live',
    active: true,
    stepIndex: 4,
  },
  reviewing: {
    label: '仕様チェック中',
    code: 'CHECK',
    tone: 'live',
    active: true,
    stepIndex: 5,
  },
  fixing: {
    label: '改善を反映中',
    code: 'FIX',
    tone: 'live',
    active: true,
    stepIndex: 3,
  },
  blocked: {
    label: '質問・確認あり',
    code: 'ASK',
    tone: 'alert',
    active: true,
    stepIndex: 3,
  },
  needs_review: {
    label: '確認が必要',
    code: 'REVIEW',
    tone: 'alert',
    active: false,
    stepIndex: 5,
  },
  done: {
    label: '完了',
    code: 'DONE',
    tone: 'done',
    active: false,
    stepIndex: 6,
  },
  failed: {
    label: '停止',
    code: 'ERROR',
    tone: 'danger',
    active: false,
    stepIndex: 0,
  },
};

export const PIPELINE_STEPS = [
  '仕様',
  'Repo',
  '制作',
  'テスト',
  '確認',
  '完了',
] as const;

export function formatRelativeTime(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'たった今';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}分前`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}時間前`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 14) return `${diffDay}日前`;
  return new Date(ts).toLocaleDateString('ja-JP', { month: 'short', day: 'numeric' });
}

export function formatTimeShort(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '';
  return new Date(ts).toLocaleTimeString('ja-JP', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}
