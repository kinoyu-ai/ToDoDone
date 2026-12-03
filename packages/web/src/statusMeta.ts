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
    code: 'メモ',
    tone: 'neutral',
    active: false,
    stepIndex: 0,
  },
  memo_only: {
    label: 'メモ',
    code: 'メモ',
    tone: 'neutral',
    active: false,
    stepIndex: 0,
  },
  queued: {
    label: '待機中',
    code: '待機中',
    tone: 'live',
    active: true,
    stepIndex: 0,
  },
  triaging: {
    label: '振分中',
    code: '振分中',
    tone: 'live',
    active: true,
    stepIndex: 1,
  },
  specifying: {
    label: '仕様作成',
    code: '仕様作成',
    tone: 'live',
    active: true,
    stepIndex: 1,
  },
  scaffolding: {
    label: '準備中',
    code: '準備中',
    tone: 'live',
    active: true,
    stepIndex: 2,
  },
  building: {
    label: '制作中',
    code: '制作中',
    tone: 'live',
    active: true,
    stepIndex: 3,
  },
  testing: {
    label: 'テスト中',
    code: 'テスト中',
    tone: 'live',
    active: true,
    stepIndex: 4,
  },
  reviewing: {
    label: '確認中',
    code: '確認中',
    tone: 'live',
    active: true,
    stepIndex: 5,
  },
  fixing: {
    label: '改善中',
    code: '改善中',
    tone: 'live',
    active: true,
    stepIndex: 3,
  },
  blocked: {
    label: '要回答',
    code: '要回答',
    tone: 'alert',
    active: true,
    stepIndex: 3,
  },
  needs_review: {
    label: '要確認',
    code: '要確認',
    tone: 'alert',
    active: false,
    stepIndex: 5,
  },
  done: {
    label: '完了',
    code: '完了',
    tone: 'done',
    active: false,
    stepIndex: 6,
  },
  failed: {
    label: '停止',
    code: '停止',
    tone: 'danger',
    active: false,
    stepIndex: 0,
  },
};

export const PIPELINE_STEPS = [
  '仕様',
  '準備',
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
