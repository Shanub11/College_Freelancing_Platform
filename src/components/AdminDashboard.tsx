import { useState, Suspense, lazy } from "react";
import { useQuery, useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import { toast } from "sonner";
import { Id } from "../../convex/_generated/dataModel";
import { SignOutButton } from "../SignOutButton";
import { AccountSettings } from "./AccountSettings";
import PromptModal from "./PromptModal";
import { ChevronDown, ChevronUp } from "lucide-react";
import type { ChatOpenData } from "@/lib/profileTypes";

const ContactMessagesPage = lazy(() => import("../pages/admin/ContactMessagesPage"));
const UsersPage = lazy(() => import("../pages/admin/UsersPage"));
const OrdersPage = lazy(() => import("../pages/admin/OrdersPage"));
const ModerationPage = lazy(() => import("../pages/admin/ModerationPage"));

export function AdminDashboard({ adminId, onOpenChat, profile }: { adminId?: Id<"users">, onOpenChat?: (data: ChatOpenData) => void, profile?: any }) {
  const [activeTab, setActiveTab] = useState<
    "verifications" | "logs" | "tickets" | "contact" | "users" | "orders" | "moderation" | "settings"
  >("verifications");
  const contactMessages = useQuery(api.contact.getContactMessages);
  const openContactCount = (contactMessages ?? []).filter((m) => m.status === "open").length;
  // Disputes raised from an order card land in the same queue as support
  // messages, so the tab badge has to count both. Counting only contact
  // messages left a freshly opened dispute invisible until an admin happened
  // to click the tab.
  const openTickets = useQuery(api.disputes.getOpenTickets);
  const openTicketCount =
    (openTickets?.disputes.length ?? 0) + (openTickets?.support.length ?? 0);
  const [expandedRequestId, setExpandedRequestId] = useState<Id<"verificationRequests"> | null>(null);
  const pendingVerifications = useQuery(api.profiles.getPendingVerifications) || [];
  const approve = useMutation(api.profiles.approveVerification);
  const reject = useMutation(api.profiles.rejectVerification);
  const [rejectRequestId, setRejectRequestId] = useState<Id<"verificationRequests"> | null>(null);
  const [isRejecting, setIsRejecting] = useState(false);

  const handleApprove = async (requestId: Id<"verificationRequests">, profileId: Id<"profiles">) => {
    try {
      await approve({ requestId, profileId });
      toast.success("Profile verification approved!");
    } catch (error) {
      toast.error("Failed to approve verification.");
      console.error(error);
    }
  };

  const handleReject = (requestId: Id<"verificationRequests">) => {
    setRejectRequestId(requestId);
  };

  const handleRejectConfirm = async (reason: string) => {
    if (!rejectRequestId) return;
    setIsRejecting(true);
    try {
      await reject({
        requestId: rejectRequestId,
        adminNotes: reason.trim() || "Does not meet verification criteria.",
      });
      toast.warning("Profile verification rejected.");
      setRejectRequestId(null);
    } catch (error) {
      toast.error("Failed to reject verification.");
      console.error(error);
    } finally {
      setIsRejecting(false);
    }
  };

  const handleRejectCancel = () => {
    if (isRejecting) return;
    setRejectRequestId(null);
  };

  const tabs = [
    ["verifications", "Verifications"],
    ["tickets", "Support tickets"],
    ["logs", "Activity logs"],
    ["contact", "Contact messages"],
    ["users", "Users"],
    ["orders", "Orders"],
    ["moderation", "Moderation"],
    ["settings", "Account Settings"],
  ] as const;

  return (
    <div className="min-h-screen bg-[#F7F5EF] dark:bg-dark-bg">
      <header className="sticky top-0 z-40 border-b border-ink-200 bg-[#F7F5EF]/92 backdrop-blur-md dark:border-dark-border dark:bg-dark-bg/92">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex flex-wrap items-center justify-between gap-3 py-4">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-8 w-8 items-center justify-center rounded bg-ink-900 dark:bg-ink-50">
                <span className="pt-0.5 font-display text-[15px] text-[#F7F5EF] dark:text-ink-900">CG</span>
              </div>
              <div className="min-w-0">
                <h1 className="truncate font-display text-[1.4rem] leading-tight text-ink-900 dark:text-ink-50">
                  Admin console
                </h1>
                <p className="text-[0.75rem] text-ink-500 dark:text-ink-400">
                  Verifications, support, orders and platform health
                </p>
              </div>
            </div>
            <SignOutButton variant="button" />
          </div>

          <nav
            aria-label="Admin sections"
            className="-mx-1 flex gap-1 overflow-x-auto pb-3 no-scrollbar"
          >
            {tabs.map(([id, label]) => (
              <button
                key={id}
                onClick={() => setActiveTab(id)}
                className={`tab ${activeTab === id ? "tab-active" : ""}`}
                aria-current={activeTab === id ? "page" : undefined}
              >
                {label}
                {id === "tickets" && openTicketCount > 0 && (
                  <span className="inline-flex min-w-[16px] items-center justify-center rounded-full bg-accent px-1 py-0.5 font-mono text-xs leading-none text-white">
                    {openTicketCount}
                  </span>
                )}
                {id === "contact" && openContactCount > 0 && (
                  <span className="inline-flex min-w-[16px] items-center justify-center rounded-full bg-accent px-1 py-0.5 font-mono text-xs leading-none text-white">
                    {openContactCount}
                  </span>
                )}
              </button>
            ))}
          </nav>
        </div>
      </header>

      <main className="py-7 sm:py-9">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          {activeTab === "verifications" ? (
            <section className="card">
              <div className="flex items-center justify-between gap-3 border-b border-ink-200 px-5 py-4 dark:border-dark-border">
                <div>
                  <h2 className="section-title">Pending verifications</h2>
                  <p className="section-note mt-0.5">Review student IDs and government IDs before approving.</p>
                </div>
                <span className="badge-neutral">{pendingVerifications.length} pending</span>
              </div>

              <div className="p-4 sm:p-5">
                {pendingVerifications.length === 0 ? (
                  <div className="empty-state">
                    <div className="empty-state-icon">
                      <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                    </div>
                    <h3 className="text-[0.9375rem] font-semibold text-ink-900 dark:text-ink-50">Nothing to review</h3>
                    <p className="section-note mt-1">No profiles are currently pending verification.</p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {pendingVerifications.map((req) => (
                      req.profileId && (
                        <div key={req._id} className="overflow-hidden rounded-md border border-ink-200 dark:border-dark-border">
                          <button
                            className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-ink-50 dark:hover:bg-dark-surface-2"
                            onClick={() => setExpandedRequestId(expandedRequestId === req._id ? null : req._id)}
                            aria-expanded={expandedRequestId === req._id}
                          >
                            <div className="min-w-0">
                              <p className="truncate text-[0.875rem] font-medium text-ink-900 dark:text-ink-50">{req.profileName}</p>
                              <p className="truncate text-[0.8125rem] text-ink-500 dark:text-ink-400">{req.collegeName}</p>
                            </div>
                            <div className="flex shrink-0 items-center gap-3">
                              <span className="hidden font-mono text-xs uppercase tracking-[0.1em] text-ink-500 dark:text-ink-400 sm:block">
                                {new Date(req._creationTime).toLocaleDateString()}
                              </span>
                              <span className="text-ink-500 dark:text-ink-400">
                                {expandedRequestId === req._id
                                  ? <ChevronUp className="h-4 w-4" strokeWidth={1.75} />
                                  : <ChevronDown className="h-4 w-4" strokeWidth={1.75} />}
                              </span>
                            </div>
                          </button>

                          {expandedRequestId === req._id && (
                            <div className="space-y-4 border-t border-ink-200 px-4 py-4 dark:border-dark-border">
                              <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-3">
                                {[
                                  ["College email", req.collegeEmail],
                                  ["Course", req.course],
                                  ["Department", req.department],
                                ].map(([label, value]) => (
                                  <div key={label}>
                                    <dt className="font-mono text-xs uppercase tracking-[0.12em] text-ink-500 dark:text-ink-400">{label}</dt>
                                    <dd className="mt-1 break-words text-[0.8125rem] text-ink-900 dark:text-ink-100">{value}</dd>
                                  </div>
                                ))}
                              </dl>

                              {req.unrecognisedDomain && (
                                <div role="note" className="alert-warning gap-2 p-3 text-[0.8125rem]">
                                  <span className="font-semibold">Unrecognised domain</span>
                                  <span className="opacity-90">
                                    This college email is not on .ac.in, .edu.in, .edu or .res.in.
                                  </span>
                                </div>
                              )}

                              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                                {req.studentIdUrl && (
                                  <a
                                    href={req.studentIdUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="btn-secondary"
                                  >
                                    View student ID
                                  </a>
                                )}
                                {req.govtIdUrl && (
                                  <a
                                    href={req.govtIdUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="btn-secondary"
                                  >
                                    View government ID
                                  </a>
                                )}
                              </div>

                              <div className="flex flex-wrap justify-end gap-2 border-t border-ink-200 pt-4 dark:border-dark-border">
                                <button onClick={() => handleReject(req._id)} className="btn-danger-quiet">
                                  Reject
                                </button>
                                <button onClick={() => handleApprove(req._id, req.profileId!)} className="btn-primary">
                                  Approve
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      )
                    ))}
                  </div>
                )}
              </div>
            </section>
          ) : activeTab === "tickets" ? (
            <TicketsList adminId={adminId} onOpenChat={onOpenChat} />
          ) : activeTab === "users" ? (
            <Suspense fallback={<PanelLoader />}>
              <UsersPage />
            </Suspense>
          ) : activeTab === "orders" ? (
            <Suspense fallback={<PanelLoader />}>
              <OrdersPage />
            </Suspense>
          ) : activeTab === "moderation" ? (
            <Suspense fallback={<PanelLoader />}>
              <ModerationPage />
            </Suspense>
          ) : activeTab === "contact" ? (
            <Suspense fallback={<PanelLoader />}>
              <ContactMessagesPage />
            </Suspense>
          ) : activeTab === "settings" ? (
            <AccountSettings profile={profile} />
          ) : (
            <ActivityLogList />
          )}
        </div>
      </main>

      <PromptModal
        isOpen={rejectRequestId !== null}
        title="Reject verification"
        message="Give a reason for rejecting this verification request. The reason is optional."
        inputLabel="Reason for rejection (optional)"
        inputPlaceholder="Does not meet verification criteria."
        confirmLabel="Reject verification"
        isLoading={isRejecting}
        onConfirm={handleRejectConfirm}
        onCancel={handleRejectCancel}
      />
    </div>
  );
}

function PanelLoader() {
  return (
    <div className="card flex items-center justify-center py-16">
      <div className="h-5 w-5 animate-spin rounded-full border-2 border-ink-200 border-t-ink-900 dark:border-dark-border dark:border-t-ink-100" />
    </div>
  );
}

export function TicketsList({ adminId, onOpenChat }: { adminId?: Id<"users">, onOpenChat?: (data: ChatOpenData) => void }) {
  const tickets = useQuery(api.disputes.getOpenTickets);
  const disputes = tickets?.disputes ?? [];
  const supportTickets = tickets?.support ?? [];
  const resolveDispute = useMutation(api.disputes.resolveDispute);
  const updateContactStatus = useMutation(api.contact.updateContactStatus);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [resolutionNotes, setResolutionNotes] = useState("");
  const [partialRefundAmount, setPartialRefundAmount] = useState("");

  const handleResolve = async (
    disputeId: Id<"disputes">,
    resolution:
      | "resolved_refund"
      | "resolved_release"
      | "resolved_general"
      | "resolved_partial",
    orderPrice?: number
  ) => {
    if (!resolutionNotes.trim()) {
      toast.error("Please provide resolution notes");
      return;
    }

    let refundAmount: number | undefined;
    if (resolution === "resolved_partial") {
      refundAmount = Number(partialRefundAmount);
      if (
        !partialRefundAmount.trim() ||
        !Number.isFinite(refundAmount) ||
        refundAmount <= 0
      ) {
        toast.error("Enter a partial refund amount greater than zero");
        return;
      }
      if (orderPrice !== undefined && refundAmount >= orderPrice) {
        toast.error("The partial refund amount must be less than the order price");
        return;
      }
    }

    try {
      await resolveDispute({
        disputeId,
        resolution,
        notes: resolutionNotes,
        ...(refundAmount !== undefined ? { refundAmount } : {}),
      });
      toast.success("Ticket resolved successfully!");
      setResolvingId(null);
      setResolutionNotes("");
      setPartialRefundAmount("");
    } catch (err: any) {
      toast.error(err.message || "Failed to resolve ticket");
    }
  };

  return (
    <section className="card">
      <div className="flex items-center justify-between gap-3 border-b border-ink-200 px-5 py-4 dark:border-dark-border">
        <div>
          <h2 className="section-title">Open support tickets</h2>
          <p className="section-note mt-0.5">Escalated orders waiting on a refund or release decision.</p>
        </div>
        <span className="badge-neutral">{disputes.length + supportTickets.length} open</span>
      </div>

      {disputes.length === 0 && supportTickets.length === 0 ? (
        <div className="p-4 sm:p-5">
          <div className="empty-state">
            <div className="empty-state-icon">
              <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M8 10h8M8 14h5m7-4a9 9 0 11-3.6 7.2L9 21l.8-4.2A9 9 0 0120 10z" /></svg>
            </div>
            <h3 className="text-[0.9375rem] font-semibold text-ink-900 dark:text-ink-50">No open tickets</h3>
            <p className="section-note mt-1">Nothing requires your attention right now.</p>
          </div>
        </div>
      ) : (
        <div className="space-y-3 p-4 sm:p-5">
          {supportTickets.map((ticket: any) => (
            <article key={ticket._id} className="rounded-md border border-ink-200 p-4 dark:border-dark-border">
              <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="text-[0.9375rem] font-semibold text-ink-900 dark:text-ink-50">
                    {ticket.subject}
                  </h3>
                  <p className="mt-0.5 text-[0.8125rem] text-ink-500 dark:text-ink-400">
                    From <span className="font-medium text-ink-700 dark:text-ink-200">{ticket.name}</span> · {ticket.email}
                  </p>
                  {(ticket.order || ticket.project || ticket.projectId || ticket.orderId) && (
                    <div className="mt-1 space-y-0.5">
                      {(ticket.order || ticket.orderId) && (
                        <p className="text-[0.75rem] text-ink-600 dark:text-ink-300">
                          <span className="font-medium">Order:</span>{" "}
                          {ticket.order?.title ?? "linked order"}{" "}
                          {ticket.order?.status && (
                            <span className="badge-neutral ml-1 align-middle">
                              {ticket.order.status}
                            </span>
                          )}
                        </p>
                      )}
                      {(ticket.project || ticket.projectId) && (
                        <p className="text-[0.75rem] text-ink-600 dark:text-ink-300">
                          <span className="font-medium">Project:</span>{" "}
                          {ticket.project?.title ?? ticket.projectId}
                        </p>
                      )}
                      <p className="font-mono text-xs text-ink-500 dark:text-ink-400">
                        {ticket.orderId ? `order ${ticket.orderId}` : ""}
                        {ticket.orderId && ticket.projectId ? " · " : ""}
                        {ticket.projectId ? `project ${ticket.projectId}` : ""}
                      </p>
                    </div>
                  )}
                </div>
                <span className="badge-neutral">Support</span>
              </div>
              <p className="rounded border border-ink-200 bg-ink-50 p-3 text-[0.8125rem] leading-relaxed text-ink-700 break-words dark:border-dark-border dark:bg-dark-surface-2 dark:text-ink-200">
                {ticket.message}
              </p>
              <div className="mt-3 flex justify-end border-t border-ink-200 pt-3 dark:border-dark-border">
                <button
                  onClick={async () => {
                    try {
                      await updateContactStatus({
                        messageId: ticket._id,
                        status: "resolved",
                        adminNote: "Resolved from the Tickets queue",
                      });
                      toast.success("Support ticket resolved.");
                    } catch (err: any) {
                      toast.error(err.message || "Failed to resolve ticket");
                    }
                  }}
                  className="btn-secondary btn-sm"
                >
                  Mark resolved
                </button>
              </div>
            </article>
          ))}
          {disputes.map((dispute: any) => (
            <article key={dispute._id} className="rounded-md border border-ink-200 p-4 dark:border-dark-border">
              <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="text-[0.9375rem] font-semibold text-ink-900 dark:text-ink-50">
                    {/* A dispute opened from an order card has no project, so
                        the order is the only human-readable reference. */}
                    {dispute.project?.title || dispute.order?.title || "Order dispute"}
                  </h3>
                  <p className="mt-0.5 text-[0.8125rem] text-ink-500 dark:text-ink-400">
                    Opened by <span className="font-medium text-ink-700 dark:text-ink-200">{dispute.creatorName}</span>
                  </p>
                </div>
                <span className="badge-warning">Needs resolution</span>
              </div>

                              <p className="rounded border border-ink-200 bg-ink-50 p-3 text-[0.8125rem] leading-relaxed text-ink-700 break-words dark:border-dark-border dark:bg-dark-surface-2 dark:text-ink-200">
                <span className="font-medium">Reason:</span> {dispute.reason}
                {typeof dispute.amount === "number" && (
                  <span className="mt-1 block">
                    <span className="font-medium">Disputed amount:</span> ₹{dispute.amount}
                  </span>
                )}
              </p>

              <div className="mt-3 border-t border-ink-200 pt-3 dark:border-dark-border">
                {resolvingId === dispute._id ? (
                  <div className="space-y-3">
                    <label className="field-label" htmlFor={`notes-${dispute._id}`}>Admin resolution notes</label>
                    <textarea
                      id={`notes-${dispute._id}`}
                      rows={2}
                      value={resolutionNotes}
                      onChange={(e) => setResolutionNotes(e.target.value)}
                      placeholder="Explain the ruling (visible in logs)…"
                      className="input-field h-auto py-2"
                    />
                    <div className="flex flex-wrap justify-end gap-2">
                      <button
                        onClick={() => {
                          setResolvingId(null);
                          setResolutionNotes("");
                          setPartialRefundAmount("");
                        }}
                        className="btn-ghost"
                      >
                        Cancel
                      </button>
                      {/* Escrow neither refunded nor released: the parties made
                          up or the complaint was unfounded. The order returns
                          to its working state so it can be finished. */}
                      <button onClick={() => handleResolve(dispute._id, "resolved_general")} className="btn-secondary">
                        Dismiss, keep escrow
                      </button>
                      {/* Split escrow: the admin enters the refund amount and
                          the rest is released. The server validates it. */}
                      {dispute.orderId && (
                        <div className="flex flex-wrap items-end gap-2">
                          <div>
                            <label
                              className="field-label"
                              htmlFor={`partial-refund-${dispute._id}`}
                            >
                              Partial refund amount (₹)
                            </label>
                            <input
                              id={`partial-refund-${dispute._id}`}
                              type="number"
                              min="1"
                              value={partialRefundAmount}
                              onChange={(e) => setPartialRefundAmount(e.target.value)}
                              className="input-field w-32 !py-1.5 !text-sm"
                              placeholder="Amount"
                            />
                          </div>
                          <button
                            onClick={() =>
                              handleResolve(
                                dispute._id,
                                "resolved_partial",
                                dispute.order?.price
                              )
                            }
                            className="btn-secondary"
                          >
                            Refund entered amount, release rest
                          </button>
                        </div>
                      )}
                      {/* Money can only move for a dispute tied to an order
                          with escrow; the backend rejects the rest. */}
                      {dispute.orderId && (
                        <>
                          <button onClick={() => handleResolve(dispute._id, "resolved_refund")} className="btn-secondary">
                            Refund client
                          </button>
                          <button onClick={() => handleResolve(dispute._id, "resolved_release")} className="btn-primary">
                            Release to freelancer
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <button
                      className="btn-ghost mr-auto"
                      onClick={() => {
                        if (onOpenChat && adminId) {
                          onOpenChat({
                            projectId: dispute.projectId || dispute.project?._id || undefined,
                            clientId: adminId,
                            freelancerId: dispute.creatorId
                          });
                        }
                      }}
                    >
                      Chat with user
                    </button>
                    <button
                      onClick={() => {
                        setResolvingId(dispute._id);
                        setResolutionNotes("");
                        setPartialRefundAmount("");
                      }}
                      className="btn-secondary"
                    >
                      Resolve ticket
                    </button>
                  </div>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

function ActivityLogList() {
  const [filterAction, setFilterAction] = useState("");
  const [filterDate, setFilterDate] = useState("");
  const [filterPerformerName, setFilterPerformerName] = useState("");

  const logs = useQuery(api.logs.getLogs, {
    action: filterAction || undefined,
    date: filterDate || undefined,
    performerName: filterPerformerName || undefined,
  });

  const clearFilters = () => {
    setFilterAction("");
    setFilterDate("");
    setFilterPerformerName("");
  };

  return (
    <section className="card overflow-hidden">
      <div className="border-b border-ink-200 px-5 py-4 dark:border-dark-border">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="section-title">Activity logs</h2>
            <p className="section-note mt-0.5">Every privileged action, in order.</p>
          </div>

          {/* Filters */}
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={filterAction}
              onChange={(e) => setFilterAction(e.target.value)}
              className="input-field h-8 w-auto py-0 text-[0.8125rem]"
              aria-label="Filter by action"
            >
              <option value="">All actions</option>
              <option value="User Login">User Login</option>
              <option value="User Logout">User Logout</option>
              <option value="Profile Created">Profile Created</option>
              <option value="Profile Updated">Profile Updated</option>
              <option value="Verification Requested">Verification Requested</option>
              <option value="Verification Approved">Verification Approved</option>
              <option value="Verification Rejected">Verification Rejected</option>
              <option value="Project Created">Project Created</option>
              <option value="Proposal Accepted">Proposal Accepted</option>
              <option value="Proposal Rejected">Proposal Rejected</option>
            </select>

            <input
              type="date"
              value={filterDate}
              onChange={(e) => setFilterDate(e.target.value)}
              className="input-field h-8 w-auto py-0 text-[0.8125rem]"
              aria-label="Filter by date"
            />

            <input
              type="text"
              placeholder="Search by name"
              value={filterPerformerName}
              onChange={(e) => setFilterPerformerName(e.target.value)}
              className="input-field h-8 w-44 py-0 text-[0.8125rem]"
              aria-label="Filter by name"
            />

            {(filterAction || filterDate || filterPerformerName) && (
              <button onClick={clearFilters} className="btn-ghost btn-sm">
                Clear
              </button>
            )}
          </div>
        </div>
      </div>

      {logs === undefined ? (
        <PanelLoader />
      ) : logs.length === 0 ? (
        <div className="p-4 sm:p-5">
          <div className="empty-state">
            <div className="empty-state-icon">
              <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" /></svg>
            </div>
            <h3 className="text-[0.9375rem] font-semibold text-ink-900 dark:text-ink-50">No log entries</h3>
            <p className="section-note mt-1">Try adjusting your filters.</p>
          </div>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="data-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Action</th>
                <th>Performed by</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody>
              {logs.map((log: any) => (
                <tr key={log._id}>
                  <td className="whitespace-nowrap font-mono text-xs text-ink-500 dark:text-ink-400">
                    {new Date(log.timestamp).toLocaleString()}
                  </td>
                  <td className="whitespace-nowrap">
                    <span className={
                      log.action.includes("Approved") ? "badge-success" :
                        log.action.includes("Rejected") ? "badge-danger" : "badge-neutral"
                    }>
                      {log.action}
                    </span>
                  </td>
                  <td className="whitespace-nowrap">
                    <div className="text-[0.8125rem] font-medium text-ink-900 dark:text-ink-50">{log.performerName}</div>
                    <div className="text-[0.75rem] text-ink-500 dark:text-ink-400">{log.performerEmail}</div>
                  </td>
                  <td className="max-w-md truncate text-ink-500 dark:text-ink-400" title={log.details}>
                    {log.details}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
