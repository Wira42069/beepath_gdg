'use client';
// Small client-side pieces that read this browser's storage.
import { statusOf, setStatus, useCompleted, useProgress } from '@/lib/store';
import { useToast } from './Toast';

export function CompletedBadge({ certId }: { certId: string }) {
  const completed = useCompleted();
  return completed[certId] ? <span className="badge done">Completed ✓</span> : null;
}

const STATUS_TEXT = { todo: 'Not started', doing: 'In progress', done: 'Done' } as const;

/** Stage status buttons. Changing it also adds the path to "My paths". */
export function StageStatus({ roleId, skillId, skillName }: { roleId: string; skillId: string; skillName: string }) {
  const progress = useProgress();
  const toast = useToast();
  const status = statusOf(progress, roleId, skillId);
  return (
    <div className="seg status" role="group" aria-label={`Your progress on ${skillName}`}>
      {(['todo', 'doing', 'done'] as const).map((v) => (
        <button
          key={v}
          type="button"
          data-v={v}
          aria-pressed={status === v}
          onClick={() => {
            setStatus(roleId, skillId, v);
            toast({ todo: 'Marked as not started', doing: 'Marked as in progress', done: 'Marked as done' }[v]);
          }}
        >
          {STATUS_TEXT[v]}
        </button>
      ))}
    </div>
  );
}
