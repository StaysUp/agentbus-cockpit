import React from 'react';
import { commentPlace, DiffComment, DiffRow, sameLine } from '../data/diffComments';
import { Button } from './Controls';

export interface Commenting {
  comments: DiffComment[];
  change: (comments: DiffComment[]) => void;
}

export function CommentBox({ comment, editing }: { comment: DiffComment; editing: Commenting }) {
  const { comments, change } = editing;
  return (
    <span className="ch-note">
      <textarea
        autoFocus={!comment.note}
        rows={2}
        aria-label={`Comment on ${commentPlace(comment)}`}
        placeholder="Comment"
        value={comment.note}
        onChange={(e) => change(comments.map((c) => c === comment ? { ...c, note: e.target.value } : c))}
      />
      <Button kind="link" small onClick={() => change(comments.filter((c) => c !== comment))}>
        Remove
      </Button>
    </span>
  );
}

// Without editing, the turn's own Changes tab stays read-only.
export function Diff({ path, rows, editing }: { path: string; rows: DiffRow[]; editing?: Commenting }) {
  const notes = editing?.comments.filter((c) => c.path === path);
  const numbered = editing && rows.some((r) => r.new ?? r.old);
  const digits = String(rows.reduce((max, r) => Math.max(max, r.new ?? r.old ?? 0), 0)).length;
  return (
    <pre className={numbered ? 'ch-diff numbered' : 'ch-diff'} style={{ '--digits': digits } as React.CSSProperties}>
      <span className="ch-lines">
        {rows.map((row, i) => {
          const n = row.new ?? row.old;
          const comment = notes?.find((c) => sameLine(c.row, row));
          const label = row.kind === 'del' ? 'removed line' : row.kind === 'add' ? 'added line' : 'line';
          return (
            <React.Fragment key={i}>
              <span className={`dl ${row.kind}`}>
                {numbered && (n ? (
                  <button
                    type="button"
                    className="dl-n"
                    data-n={n}
                    title="Comment on this line"
                    aria-label={`Comment on ${label} ${n}`}
                    onClick={(e) => {
                      if (comment) e.currentTarget.parentElement?.nextElementSibling?.querySelector('textarea')?.focus();
                      else editing.change([...editing.comments, { path, row, note: '' }]);
                    }}
                  />
                ) : <span className="dl-n" />)}
                {row.text || ' '}
              </span>
              {comment && editing && <CommentBox comment={comment} editing={editing} />}
            </React.Fragment>
          );
        })}
      </span>
    </pre>
  );
}
