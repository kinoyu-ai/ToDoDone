import React from 'react';

interface MarkdownViewProps {
  text: string;
  className?: string;
}

function renderInline(text: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const regex =
    /`([^`]+)`|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|\[([^\]]+)\]\((?:file|conversation):\/\/[^\s)]+\)|\*\*([^*]+)\*\*|~~([^~]+)~~|\*([^*\n]+)\*/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    if (match[1] !== undefined) {
      nodes.push(
        <code
          key={key++}
          className="font-mono-data rounded-md bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[0.88em] text-[var(--ink)]"
        >
          {match[1]}
        </code>,
      );
    } else if (match[2] !== undefined && match[3] !== undefined) {
      nodes.push(
        <a
          key={key++}
          href={match[3]}
          target="_blank"
          rel="noopener noreferrer"
          className="text-[var(--accent)] underline decoration-[var(--accent-border)] underline-offset-2 hover:opacity-80"
        >
          {match[2]}
        </a>,
      );
    } else if (match[4] !== undefined) {
      nodes.push(
        <code
          key={key++}
          className="font-mono-data rounded-md bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[0.88em] text-[var(--ink)]"
        >
          {match[4]}
        </code>,
      );
    } else if (match[5] !== undefined) {
      nodes.push(
        <strong key={key++} className="font-semibold text-[var(--ink)]">
          {match[5]}
        </strong>,
      );
    } else if (match[6] !== undefined) {
      nodes.push(
        <del key={key++} className="opacity-65">
          {match[6]}
        </del>,
      );
    } else if (match[7] !== undefined) {
      nodes.push(<span key={key++} className="font-medium">{match[7]}</span>);
    }
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

function isTableSeparator(line: string): boolean {
  return /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line);
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

export function MarkdownView({ text, className = '' }: MarkdownViewProps) {
  const normalized = (text || '').replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i++;
      continue;
    }

    const fence = line.match(/^```(\S*)/);
    if (fence) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push(
        <pre
          key={key++}
          className="font-mono-data my-2 overflow-x-auto rounded-2xl bg-[var(--bg-surface-secondary)] p-3.5 text-[12.5px] leading-relaxed text-[var(--ink)]"
        >
          <code>{codeLines.join('\n')}</code>
        </pre>,
      );
      continue;
    }

    const heading = line.match(/^(#{1,4})\s+(.+)$/);
    if (heading) {
      const level = heading[1].length;
      const cls =
        level === 1
          ? 'mt-3.5 mb-1.5 text-[17px] font-semibold tracking-[-0.015em] text-[var(--ink)]'
          : level === 2
            ? 'mt-3 mb-1 text-[15.5px] font-semibold text-[var(--ink)]'
            : 'mt-2.5 mb-1 text-[14.5px] font-semibold text-[var(--ink)]';
      blocks.push(
        <div key={key++} className={cls}>
          {renderInline(heading[2])}
        </div>,
      );
      i++;
      continue;
    }

    if (/^\s*(?:---+|___+|\*\*\*+)\s*$/.test(line)) {
      blocks.push(<hr key={key++} className="my-3 border-[var(--separator-inset)]" />);
      i++;
      continue;
    }

    if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      blocks.push(
        <div key={key++} className="my-2.5 overflow-x-auto rounded-2xl border border-[var(--border)]">
          <table className="w-full border-collapse text-left text-[13px]">
            <thead className="bg-[var(--bg-surface-secondary)]">
              <tr>
                {headers.map((h, idx) => (
                  <th
                    key={idx}
                    className="border-b border-[var(--separator-inset)] px-3 py-2 font-semibold text-[var(--ink)]"
                  >
                    {renderInline(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, rIdx) => (
                <tr
                  key={rIdx}
                  className="border-b border-[var(--separator-inset)] last:border-b-0"
                >
                  {headers.map((_, cIdx) => (
                    <td key={cIdx} className="px-3 py-2 align-top text-[var(--ink-2)]">
                      {renderInline(r[cIdx] ?? '')}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    if (/^\s*>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ''));
        i++;
      }
      blocks.push(
        <blockquote
          key={key++}
          className="my-2 rounded-xl bg-[var(--bg-surface-secondary)] px-3.5 py-2.5 text-[13.5px] text-[var(--ink-2)]"
        >
          {quoteLines.map((ql, qIdx) => (
            <div key={qIdx}>{renderInline(ql)}</div>
          ))}
        </blockquote>,
      );
      continue;
    }

    if (/^\s*[-*•]\s+/.test(line)) {
      const items: Array<{ checked: boolean | null; content: string }> = [];
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
        const body = lines[i].replace(/^\s*[-*•]\s+/, '');
        const chk = body.match(/^\[([ xX])\]\s+(.+)$/);
        if (chk) {
          items.push({ checked: chk[1].toLowerCase() === 'x', content: chk[2] });
        } else {
          items.push({ checked: null, content: body });
        }
        i++;
      }
      blocks.push(
        <ul key={key++} className="my-1.5 space-y-1 pl-4">
          {items.map((it, idx) => (
            <li
              key={idx}
              className={
                it.checked === null ? 'list-disc' : 'list-none -ml-4 flex items-start gap-2'
              }
            >
              {it.checked !== null && (
                <span className="mt-0.5 text-[12px] text-[var(--ink-2)]">
                  {it.checked ? '✓' : '○'}
                </span>
              )}
              <span>{renderInline(it.content)}</span>
            </li>
          ))}
        </ul>,
      );
      continue;
    }

    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+[.)]\s+/, ''));
        i++;
      }
      blocks.push(
        <ol key={key++} className="my-1.5 list-decimal space-y-1 pl-5">
          {items.map((it, idx) => (
            <li key={idx}>{renderInline(it)}</li>
          ))}
        </ol>,
      );
      continue;
    }

    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^```/.test(lines[i]) &&
      !/^#{1,4}\s+/.test(lines[i]) &&
      !/^\s*[-*•]\s+/.test(lines[i]) &&
      !/^\s*\d+[.)]\s+/.test(lines[i]) &&
      !/^\s*>\s?/.test(lines[i]) &&
      !/^\s*(?:---+|___+|\*\*\*+)\s*$/.test(lines[i])
    ) {
      paraLines.push(lines[i]);
      i++;
    }
    blocks.push(
      <p key={key++} className="my-1.5 leading-relaxed">
        {paraLines.map((pl, pIdx) => (
          <React.Fragment key={pIdx}>
            {pIdx > 0 && <br />}
            {renderInline(pl)}
          </React.Fragment>
        ))}
      </p>,
    );
  }

  return <div className={`break-words text-[14px] leading-relaxed ${className}`}>{blocks}</div>;
}
