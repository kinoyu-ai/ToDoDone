import type { TaskStatus } from '@tododone/shared';

export interface StatusDisplay {
  label: string;
  shortLabel: string;
  bg: string;
  fg: string;
  dot: string;
  active: boolean;
  stepIndex: number; // 0..5
}

export const STATUS_META: Record<TaskStatus, StatusDisplay> = {
  draft: {
    label: 'メモ（検知待ち）',
    shortLabel: 'メモ',
    bg: '#EDE9E0',
    fg: '#57534E',
    dot: '#A8A29E',
    active: false,
    stepIndex: 0,
  },
  memo_only: {
    label: '通常メモ',
    shortLabel: '通常メモ',
    bg: '#EDE9E0',
    fg: '#57534E',
    dot: '#A8A29E',
    active: false,
    stepIndex: 0,
  },
  queued: {
    label: '自動検知済み・待機中',
    shortLabel: '待機中',
    bg: '#EDE9E0',
    fg: '#44403C',
    dot: '#78716C',
    active: true,
    stepIndex: 0,
  },
  triaging: {
    label: 'ローカルLLMが内容判定中',
    shortLabel: '自動判定中',
    bg: '#EDF4FA',
    fg: '#255B8C',
    dot: '#255B8C',
    active: true,
    stepIndex: 1,
  },
  specifying: {
    label: '仕様書を作成中',
    shortLabel: '仕様策定',
    bg: '#EDF4FA',
    fg: '#255B8C',
    dot: '#255B8C',
    active: true,
    stepIndex: 1,
  },
  scaffolding: {
    label: 'リポジトリ作成中',
    shortLabel: 'Repo作成',
    bg: '#EDF4FA',
    fg: '#255B8C',
    dot: '#255B8C',
    active: true,
    stepIndex: 2,
  },
  building: {
    label: 'Orcaで制作中',
    shortLabel: '制作中',
    bg: '#FBF0EB',
    fg: '#B84A27',
    dot: '#B84A27',
    active: true,
    stepIndex: 3,
  },
  testing: {
    label: '自動テスト実行中',
    shortLabel: 'テスト中',
    bg: '#EDF4FA',
    fg: '#255B8C',
    dot: '#255B8C',
    active: true,
    stepIndex: 4,
  },
  reviewing: {
    label: '仕様ベース評価中',
    shortLabel: '評価中',
    bg: '#EDF4FA',
    fg: '#255B8C',
    dot: '#255B8C',
    active: true,
    stepIndex: 5,
  },
  fixing: {
    label: 'フィードバック修正中',
    shortLabel: '修正中',
    bg: '#FBF0EB',
    fg: '#B84A27',
    dot: '#B84A27',
    active: true,
    stepIndex: 3,
  },
  blocked: {
    label: 'Orca確認待ち',
    shortLabel: '確認待ち',
    bg: '#FEF6E7',
    fg: '#A15C07',
    dot: '#D97706',
    active: true,
    stepIndex: 3,
  },
  needs_review: {
    label: '確認・フィードバック待ち',
    shortLabel: '要確認',
    bg: '#FEF6E7',
    fg: '#A15C07',
    dot: '#D97706',
    active: false,
    stepIndex: 5,
  },
  done: {
    label: 'Done',
    shortLabel: 'Done',
    bg: '#ECF7F1',
    fg: '#1B6B4A',
    dot: '#1B6B4A',
    active: false,
    stepIndex: 6,
  },
  failed: {
    label: '停止・エラー',
    shortLabel: 'エラー',
    bg: '#FEF2F2',
    fg: '#B42318',
    dot: '#B42318',
    active: false,
    stepIndex: 0,
  },
};

export const PIPELINE_STEPS = [
  '仕様策定',
  'Repo作成',
  'Orca制作',
  '自動テスト',
  '仕様評価',
  'Done',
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
