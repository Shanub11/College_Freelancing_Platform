import { useState } from "react";
import { useQuery, useMutation } from "convex/react";
import { api } from "../../../convex/_generated/api";
import { Id } from "../../../convex/_generated/dataModel";
import { Inbox, ChevronDown, ChevronUp, Clock, Save, Loader2 } from "lucide-react";

type ContactStatus = "open" | "in_progress" | "resolved";
type FilterTab = "all" | ContactStatus;

function timeAgo(ts: number): string {
  const diff = Date.now() - ts;
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(ts).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

const STATUS_BADGE: Record<ContactStatus, string> = {
  open: "badge-warning",
  in_progress: "badge-neutral",
  resolved: "badge-success",
};

const STATUS_LABEL: Record<ContactStatus, string> = {
  open: "Open",
  in_progress: "In Progress",
  resolved: "Resolved",
};

export default function ContactMessagesPage() {
  const messages = useQuery(api.contact.getContactMessages);
  const updateStatus = useMutation(api.contact.updateContactStatus);

  const [filter, setFilter] = useState<FilterTab>("all");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [adminNotes, setAdminNotes] = useState<Record<string, string>>({});
  const [savingNote, setSavingNote] = useState<string | null>(null);
  const [updatingStatus, setUpdatingStatus] = useState<string | null>(null);

  if (messages === undefined) {
    return (
      <div className="p-12 text-center">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-ink-500 mx-auto mb-4" />
        <p className="text-[0.8125rem] text-ink-500 dark:text-ink-400">Loading contact messages…</p>
      </div>
    );
  }

  const filtered = messages.filter(
    (m) => filter === "all" || m.status === filter
  );

  const counts: Record<FilterTab, number> = {
    all: messages.length,
    open: messages.filter((m) => m.status === "open").length,
    in_progress: messages.filter((m) => m.status === "in_progress").length,
    resolved: messages.filter((m) => m.status === "resolved").length,
  };

  const tabs: { value: FilterTab; label: string }[] = [
    { value: "all", label: "All" },
    { value: "open", label: "Open" },
    { value: "in_progress", label: "In Progress" },
    { value: "resolved", label: "Resolved" },
  ];

  const handleStatusUpdate = async (
    messageId: Id<"contactMessages">,
    newStatus: ContactStatus
  ) => {
    setUpdatingStatus(messageId);
    try {
      await updateStatus({ messageId, status: newStatus });
    } catch (err) {
      console.error("Failed to update status:", err);
    } finally {
      setUpdatingStatus(null);
    }
  };

  const handleSaveNote = async (messageId: Id<"contactMessages">) => {
    setSavingNote(messageId);
    try {
      const note = adminNotes[messageId] ?? "";
      await updateStatus({
        messageId,
        status:
          messages.find((m) => m._id === messageId)?.status ?? "open",
        adminNote: note,
      });
    } catch (err) {
      console.error("Failed to save note:", err);
    } finally {
      setSavingNote(null);
    }
  };

  return (
    <div>
      <div className="mb-6">
        <h2 className="section-title flex items-center gap-2">
          <Inbox className="h-4 w-4 text-ink-500 dark:text-ink-400" />
          Contact messages
        </h2>
        <p className="page-subtitle mt-1">
          Manage contact form submissions from users and visitors.
        </p>
      </div>

      {/* Filter tabs */}
      <div className="mb-5 flex flex-wrap gap-1.5">
        {tabs.map((tab) => (
          <button
            key={tab.value}
            onClick={() => setFilter(tab.value)}
            aria-pressed={filter === tab.value}
            className={`tab ${filter === tab.value ? "tab-active" : ""}`}
          >
            {tab.label}
            <span className="font-mono text-[10px] opacity-60">{counts[tab.value]}</span>
          </button>
        ))}
      </div>

      {/* Messages */}
      {filtered.length === 0 ? (
        <div className="empty-state">
          <span className="empty-state-icon">
            <Inbox className="h-5 w-5" />
          </span>
          <h3 className="text-[0.9375rem] font-semibold text-ink-900 dark:text-ink-50">
            No messages
          </h3>
          <p className="mt-1 max-w-sm text-[0.8125rem] text-ink-500 dark:text-ink-400">
            {filter === "all"
              ? "No contact messages have been submitted yet."
              : `No ${STATUS_LABEL[filter as ContactStatus].toLowerCase()} messages.`}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map((msg) => {
            const isExpanded = expandedId === msg._id;
            const status = msg.status as ContactStatus;
            return (
              <div
                key={msg._id}
                className="card overflow-hidden"
              >
                {/* Card header */}
                <div className="p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap mb-1">
                        <span className={STATUS_BADGE[status]}>
                          {STATUS_LABEL[status]}
                        </span>
                        <span className="truncate text-[0.875rem] font-semibold text-ink-900 dark:text-ink-50">
                          {msg.subject}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[0.75rem] text-ink-500 dark:text-ink-400">
                        <span className="font-medium text-ink-700 dark:text-ink-200">
                          {msg.name}
                        </span>
                        <span>·</span>
                        <span>{msg.email}</span>
                        <span>·</span>
                        <span className="chip">
                          {msg.source === "dashboard"
                            ? "From Dashboard"
                            : "From Landing Page"}
                        </span>
                      </div>
                      {(msg.projectId || msg.orderId) && (
                        <p className="mt-1 font-mono text-[10px] uppercase tracking-[0.08em] text-ink-500 dark:text-ink-400">
                          {msg.orderId ? `Order ${msg.orderId}` : ""}
                          {msg.orderId && msg.projectId ? " · " : ""}
                          {msg.projectId ? `Project ${msg.projectId}` : ""}
                        </p>
                      )}
                      {!isExpanded && (
                        <p className="mt-2 line-clamp-2 text-[0.8125rem] leading-relaxed text-ink-500 dark:text-ink-300">
                          {msg.message.length > 150
                            ? msg.message.slice(0, 150) + "..."
                            : msg.message}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-3 flex-shrink-0">
                      <span className="flex items-center gap-1 whitespace-nowrap text-[0.6875rem] text-ink-500 dark:text-ink-400">
                        <Clock className="h-3 w-3" />
                        {timeAgo(msg._creationTime)}
                      </span>
                    </div>
                  </div>

                  {/* Action row */}
                  <div className="mt-3 flex items-center justify-between border-t border-ink-200/70 pt-2.5 dark:border-dark-border/70">
                    <button
                      onClick={() =>
                        setExpandedId(isExpanded ? null : msg._id)
                      }
                      className="btn-ghost btn-sm gap-1 px-2 text-[0.75rem]"
                    >
                      {isExpanded ? (
                        <>
                          <ChevronUp className="w-3 h-3" /> Collapse
                        </>
                      ) : (
                        <>
                          <ChevronDown className="w-3 h-3" /> View full
                        </>
                      )}
                    </button>

                    <div className="flex items-center gap-2">
                      {status === "open" && (
                        <>
                          <button
                            onClick={() =>
                              handleStatusUpdate(msg._id, "in_progress")
                            }
                            disabled={updatingStatus === msg._id}
                            className="btn-secondary btn-sm"
                          >
                            {updatingStatus === msg._id ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              "Mark In Progress"
                            )}
                          </button>
                          <button
                            onClick={() =>
                              handleStatusUpdate(msg._id, "resolved")
                            }
                            disabled={updatingStatus === msg._id}
                            className="btn-secondary btn-sm text-[var(--success-fg)]"
                          >
                            Mark Resolved
                          </button>
                        </>
                      )}
                      {status === "in_progress" && (
                        <button
                          onClick={() =>
                            handleStatusUpdate(msg._id, "resolved")
                          }
                          disabled={updatingStatus === msg._id}
                          className="btn-secondary btn-sm text-[var(--success-fg)]"
                        >
                          {updatingStatus === msg._id ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            "Mark Resolved"
                          )}
                        </button>
                      )}
                      {status === "resolved" && (
                        <span className="text-[0.75rem] italic text-ink-500 dark:text-ink-400">
                          Resolved
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Expanded content */}
                {isExpanded && (
                  <div className="space-y-4 border-t border-ink-200 bg-ink-50/70 p-4 dark:border-dark-border dark:bg-dark-surface-2/40">
                    <div>
                      <p className="mb-1 font-mono text-[10px] uppercase tracking-[0.1em] text-ink-500 dark:text-ink-400">
                        Full message
                      </p>
                      <p className="whitespace-pre-wrap text-[0.8125rem] leading-relaxed text-ink-700 dark:text-ink-200">
                        {msg.message}
                      </p>
                    </div>

                    {msg.resolvedAt && (
                      <p className="text-[0.6875rem] text-ink-500 dark:text-ink-400">
                        Resolved at{" "}
                        {new Date(msg.resolvedAt).toLocaleString("en-IN")}
                      </p>
                    )}

                    {/* Admin note */}
                    <div>
                      <label
                        htmlFor={`admin-note-${msg._id}`}
                        className="mb-1 block font-mono text-[10px] uppercase tracking-[0.1em] text-ink-500 dark:text-ink-400"
                      >
                        Admin Note (internal)
                      </label>
                      <textarea
                        id={`admin-note-${msg._id}`}
                        rows={2}
                        value={
                          adminNotes[msg._id] !== undefined
                            ? adminNotes[msg._id]
                            : msg.adminNote || ""
                        }
                        onChange={(e) =>
                          setAdminNotes({
                            ...adminNotes,
                            [msg._id]: e.target.value,
                          })
                        }
                        placeholder="Add an internal note..."
                        className="input-field"
                      />
                      <div className="flex justify-end mt-2">
                        <button
                          onClick={() => handleSaveNote(msg._id)}
                          disabled={savingNote === msg._id}
                          className="btn-secondary btn-sm gap-1.5"
                        >
                          {savingNote === msg._id ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Save className="w-3 h-3" />
                          )}
                          Save Note
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
