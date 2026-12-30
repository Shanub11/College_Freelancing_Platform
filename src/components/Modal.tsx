import { ReactNode, useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

export interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  description?: ReactNode;
  size?: "sm" | "md" | "lg" | "xl" | "2xl";
  /** While busy (submitting), Escape, overlay clicks and the close button do nothing. */
  isBusy?: boolean;
  showHeader?: boolean;
  hideCloseButton?: boolean;
  overlayClassName?: string;
  contentClassName?: string;
  bodyClassName?: string;
  footerClassName?: string;
  initialFocusRef?: React.RefObject<HTMLElement | null>;
}

const SIZE_CLASS: Record<NonNullable<ModalProps["size"]>, string> = {
  sm: "max-w-sm",
  md: "max-w-md",
  lg: "max-w-lg",
  xl: "max-w-2xl",
  "2xl": "max-w-5xl",
};

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "area[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "iframe",
  "object",
  "embed",
  "[contenteditable]",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

function getFocusable(container: HTMLElement | null): HTMLElement[] {
  if (!container) return [];
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => el.getAttribute("aria-hidden") !== "true"
  );
}

/**
 * The single accessible dialog used by the app.
 *
 * - role="dialog", aria-modal, labelled by its title
 * - Escape closes unless `isBusy`
 * - Tab is trapped inside the dialog
 * - Focus returns to the element that opened the dialog
 */
export default function Modal({
  isOpen,
  onClose,
  title,
  children,
  footer,
  description,
  size = "md",
  isBusy = false,
  showHeader = true,
  hideCloseButton = false,
  overlayClassName = "",
  contentClassName = "",
  bodyClassName = "modal-body",
  footerClassName = "modal-footer",
  initialFocusRef,
}: ModalProps) {
  const titleId = useId();
  const contentRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  // Remember the opener, move focus into the dialog, and restore focus on close.
  useEffect(() => {
    if (!isOpen) return;
    openerRef.current = document.activeElement as HTMLElement | null;

    const preferred = initialFocusRef?.current;
    if (preferred) {
      preferred.focus();
    } else {
      const focusable = getFocusable(contentRef.current);
      if (focusable.length > 0) focusable[0].focus();
      else contentRef.current?.focus();
    }

    return () => {
      const opener = openerRef.current;
      if (opener && document.contains(opener)) {
        opener.focus();
      }
    };
    // initialFocusRef is stable for the life of a dialog; only re-run on open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  // Escape to close and a keyboard focus trap.
  useEffect(() => {
    if (!isOpen) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (isBusy) return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }

      if (event.key !== "Tab") return;
      const container = contentRef.current;
      if (!container) return;
      const focusable = getFocusable(container);

      if (focusable.length === 0) {
        event.preventDefault();
        container.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement as HTMLElement | null;
      const inside = active ? container.contains(active) : false;

      if (event.shiftKey) {
        if (!inside || active === first) {
          event.preventDefault();
          last.focus();
        }
      } else if (!inside || active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [isOpen, isBusy, onClose]);

  if (!isOpen) return null;

  const requestClose = () => {
    if (!isBusy) onClose();
  };

  return createPortal(
    <div className={`modal-overlay ${overlayClassName}`} onClick={requestClose}>
      <div
        ref={contentRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={`modal-content ${SIZE_CLASS[size]} ${contentClassName}`}
        onClick={(e) => e.stopPropagation()}
      >
        {showHeader ? (
          <div className="modal-header items-center">
            <div className="min-w-0">
              <h2
                id={titleId}
                className="text-[1.0625rem] font-semibold text-ink-900 dark:text-ink-50"
              >
                {title}
              </h2>
              {description ? (
                <div className="mt-0.5 text-[0.75rem] text-ink-500 dark:text-ink-400">
                  {description}
                </div>
              ) : null}
            </div>
            {!hideCloseButton && (
              <button
                type="button"
                onClick={requestClose}
                disabled={isBusy}
                className="btn-icon btn-icon-sm -mr-1.5"
                aria-label="Close"
              >
                <X className="h-4 w-4" strokeWidth={1.75} />
              </button>
            )}
          </div>
        ) : (
          <h2 id={titleId} className="sr-only">
            {title}
          </h2>
        )}
        <div className={bodyClassName}>{children}</div>
        {footer ? <div className={footerClassName}>{footer}</div> : null}
      </div>
    </div>,
    document.body
  );
}
