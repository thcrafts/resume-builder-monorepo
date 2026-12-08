/** Toast body with one action button (e.g. "Create folder"). */
export function ActionToast({ text, action, onAction }: { text: string; action: string; onAction: () => void }) {
  return (
    <div className="space-y-2 text-sm">
      <p>{text}</p>
      <button
        type="button"
        onClick={onAction}
        className="rounded-md border border-current px-2 py-0.5 text-xs font-semibold hover:bg-black/5"
      >
        {action}
      </button>
    </div>
  );
}
