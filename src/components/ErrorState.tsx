import { AlertTriangle } from "lucide-react";

interface ErrorStateProps {
  title?: string;
  message?: string;
  onRetry?: () => void;
}

export default function ErrorState({
  title = "Something went wrong",
  message = "Please refresh the page and try again.",
  onRetry,
}: ErrorStateProps) {
  return (
    <div className="py-16 text-center flex flex-col items-center justify-center animate-fade-in">
      <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-full bg-[var(--danger-bg)] text-[var(--danger-fg)]">
        <AlertTriangle className="h-5 w-5" strokeWidth={1.75} />
      </div>
      <h3 className="text-[1.0625rem] font-semibold text-ink-900 dark:text-ink-50">{title}</h3>
      <p className="mt-1.5 max-w-xs text-[0.875rem] text-ink-500 dark:text-ink-400">{message}</p>
      {onRetry && (
        <button onClick={onRetry} className="btn-secondary mt-6">
          Try again
        </button>
      )}
    </div>
  );
}