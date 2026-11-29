import { useState, Suspense, lazy } from "react";
import { useQuery, useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import { toast } from "sonner";
import { Id } from "../../convex/_generated/dataModel";
import { SignOutButton } from "../SignOutButton";
import type { ChatOpenData } from "@/lib/profileTypes";

const ContactMessagesPage = lazy(() => import("../pages/admin/ContactMessagesPage"));
const UsersPage = lazy(() => import("../pages/admin/UsersPage"));
const OrdersPage = lazy(() => import("../pages/admin/OrdersPage"));
const ModerationPage = lazy(() => import("../pages/admin/ModerationPage"));

export function AdminDashboard({ adminId, onOpenChat }: { adminId?: Id<"users">, onOpenChat?: (data: ChatOpenData) => void }) {
  const [activeTab, setActiveTab] = useState<
    "verifications" | "logs" | "tickets" | "contact" | "users" | "orders" | "moderation"
  >("verifications");
  const contactMessages = useQuery(api.contact.getContactMessages);
  const openContactCount = (contactMessages ?? []).filter((m) => m.status === "open").length;
  const [expandedRequestId, setExpandedRequestId] = useState<Id<"verificationRequests"> | null>(null);
  const pendingVerifications = useQuery(api.profiles.getPendingVerifications) || [];
  const approve = useMutation(api.profiles.approveVerification);
  const reject = useMutation(api.profiles.rejectVerification);

  const handleApprove = async (requestId: Id<"verificationRequests">, profileId: Id<"profiles">) => {
    try {
      await approve({ requestId, profileId });
      toast.success("Profile verification approved!");
    } catch (error) {
      toast.error("Failed to approve verification.");
      console.error(error);
    }
  };

  const handleReject = async (requestId: Id<"verificationRequests">) => {
    const reason = window.prompt("Reason for rejection (optional):");
    if (reason === null) return; // User cancelled

    try {
      await reject({ requestId, adminNotes: reason || "Does not meet verification criteria." });
      toast.warning("Profile verification rejected.");
    } catch (error) {
      toast.error("Failed to reject verification.");
      console.error(error);
    }
  };

  const tabs = [
    ["verifications", "Verifications"],
    ["tickets", "Support tickets"],
    ["logs", "Activity logs"],
    ["contact", "Contact messages"],
    ["users", "Users"],
    ["orders", "Orders"],
    ["moderation", "Moderation"],
  ] as const;

  const tabClass = (id: string) =>
    `shrink-0 whitespace-nowrap px-3 py-1.5 rounded text-[0.8125rem] font-medium transition-colors ${
      activeTab === id
        ? "bg-ink-900 text-[#F7F5EF] dark:bg-ink-50 dark:text-ink-900"
        : "text-ink-600 dark:text-ink-300 hover:bg-ink-100 dark:hover:bg-dark-surface-2 hover:text-ink-900 dark:hover:text-white"
    }`;

  return (
    <div className="min-h-screen bg-[#F7F5EF] dark:bg-dark-bg">
      <header className="sticky top-0 z-40 border-b border-ink-200 dark:border-dark-border bg-[#F7F5EF]/95 dark:bg-dark-bg/95 backdrop-blur-sm">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h1 className="font-display text-[1.6rem] leading-tight text-ink-900 dark:text-white truncate">Admin</h1>
              <p className="text-xs text-ink-500 dark:text-ink-400">Verifications, support, orders and platform health</p>
            </div>
            <SignOutButton />
          </div>

          <nav aria-label="Admin sections" className="mt-3 flex flex-wrap gap-1">
            {tabs.map(([id, label]) => (
              <button key={id} onClick={() => setActiveTab(id)} className={tabClass(id)} aria-current={activeTab === id ? "page" : undefined}>
                {label}
                {id === "contact" && openContactCount > 0 && (
                  <span className="ml-1.5 inline-flex items-center justify-center min-w-[16px] px-1 py-0.5 text-[10px] font-mono bg-red-500 text-white rounded-full">
                    {openContactCount}
                  </span>
                )}
              </button>
            ))}
          </nav>
        </div>
      </header>
      <main className="py-8">
        <div className="max-w-7xl mx-auto sm:px-6 lg:px-8">
          {activeTab === "verifications" ? (
            <div className="bg-white dark:bg-dark-surface shadow-sm rounded-lg">
            <div className="px-4 py-5 sm:p-6">
              <h3 className="text-lg leading-6 font-medium text-gray-900 dark:text-white">
                Pending Verifications ({pendingVerifications.length})
              </h3>
              <div className="mt-4">
                {pendingVerifications.length === 0 ? (
                  <p className="text-gray-500 dark:text-gray-400">No profiles are currently pending verification.</p>
                ) : (
                  <div className="space-y-4">
                    {pendingVerifications.map((req) => (
                      req.profileId && (
                        <div key={req._id} className="border bg-white dark:bg-dark-surface rounded-lg shadow-sm">
                          <div 
                            className="p-4 flex items-center justify-between cursor-pointer"
                            onClick={() => setExpandedRequestId(expandedRequestId === req._id ? null : req._id)}
                          >
                            <div>
                              <p className="text-sm font-medium text-gray-900 dark:text-white">{req.profileName}</p>
                              <p className="text-sm text-gray-500 dark:text-gray-400">{req.collegeName}</p>
                            </div>
                            <div className="flex items-center gap-4">
                              <span className="text-xs text-gray-400 dark:text-gray-500">
                                {new Date(req._creationTime).toLocaleDateString()}
                              </span>
                              <button className="text-gray-500 dark:text-gray-400 hover:text-gray-700">
                                {expandedRequestId === req._id ? '▲' : '▼'}
                              </button>
                            </div>
                          </div>
                          {expandedRequestId === req._id && (
                            <div className="border-t p-4 space-y-4">
                              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-sm">
                                <div>
                                  <p className="font-medium text-gray-500 dark:text-gray-400">College Email</p>
                                  <p className="text-gray-900 dark:text-white">{req.collegeEmail}</p>
                                </div>
                                <div>
                                  <p className="font-medium text-gray-500 dark:text-gray-400">Course</p>
                                  <p className="text-gray-900 dark:text-white">{req.course}</p>
                                </div>
                                <div>
                                  <p className="font-medium text-gray-500 dark:text-gray-400">Department</p>
                                  <p className="text-gray-900 dark:text-white">{req.department}</p>
                                </div>
                              </div>
                              <div className="grid grid-cols-2 gap-4">
                                {req.studentIdUrl && (
                                  <a href={req.studentIdUrl} target="_blank" rel="noopener noreferrer" className="bg-gray-100 dark:bg-dark-surface-2 p-3 rounded-lg text-center hover:bg-gray-200 transition-colors">
                                    View Student ID
                                  </a>
                                )}
                                {req.govtIdUrl && (
                                  <a href={req.govtIdUrl} target="_blank" rel="noopener noreferrer" className="bg-gray-100 dark:bg-dark-surface-2 p-3 rounded-lg text-center hover:bg-gray-200 transition-colors">
                                    View Government ID
                                  </a>
                                )}
                              </div>
                              <div className="flex justify-end gap-3 pt-4">
                                <button
                                  onClick={() => handleReject(req._id)}
                                  className="bg-red-600 text-white px-4 py-2 rounded-md text-sm font-medium hover:bg-red-700"
                                >
                                  Reject
                                </button>
                                <button
                                  onClick={() => handleApprove(req._id, req.profileId!)}
                                  className="bg-green-600 text-white px-4 py-2 rounded-md text-sm font-medium hover:bg-green-700"
                                >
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
            </div>
            </div>
          ) : activeTab === "tickets" ? (
            <TicketsList adminId={adminId} onOpenChat={onOpenChat} />
          ) : activeTab === "users" ? (
            <Suspense fallback={<div className="p-12 text-center"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-ink-500 mx-auto" /></div>}>
              <UsersPage />
            </Suspense>
          ) : activeTab === "orders" ? (
            <Suspense fallback={<div className="p-12 text-center"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-ink-500 mx-auto" /></div>}>
              <OrdersPage />
            </Suspense>
          ) : activeTab === "moderation" ? (
            <Suspense fallback={<div className="p-12 text-center"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-ink-500 mx-auto" /></div>}>
              <ModerationPage />
            </Suspense>
          ) : activeTab === "contact" ? (
            <Suspense fallback={<div className="p-12 text-center"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-ink-500 mx-auto" /></div>}>
              <ContactMessagesPage />
            </Suspense>
          ) : (
            <ActivityLogList />
          )}
        </div>
      </main>
    </div>
  );
}

function TicketsList({ adminId, onOpenChat }: { adminId?: Id<"users">, onOpenChat?: (data: ChatOpenData) => void }) {
  const disputes = useQuery(api.disputes.getOpenDisputes) || [];
  const resolveDispute = useMutation(api.disputes.resolveDispute);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [resolutionNotes, setResolutionNotes] = useState("");

  const handleResolve = async (disputeId: Id<"disputes">, resolution: "resolved_refund" | "resolved_release") => {
    if (!resolutionNotes.trim()) {
      toast.error("Please provide resolution notes");
      return;
    }

    try {
      await resolveDispute({ disputeId, resolution, notes: resolutionNotes });
      toast.success("Ticket resolved successfully!");
      setResolvingId(null);
      setResolutionNotes("");
    } catch (err: any) {
      toast.error(err.message || "Failed to resolve ticket");
    }
  };

  return (
    <div className="bg-white dark:bg-dark-surface shadow-sm rounded-lg p-6">
      <h3 className="text-lg leading-6 font-medium text-gray-900 dark:text-white mb-4">
        Open Support Tickets ({disputes.length})
      </h3>
      {disputes.length === 0 ? (
        <p className="text-gray-500 dark:text-gray-400">No open tickets requiring your attention.</p>
      ) : (
        <div className="space-y-6">
          {disputes.map((dispute: any) => (
            <div key={dispute._id} className="border border-red-200 dark:border-danger-500/30 rounded-lg p-4 bg-red-50 dark:bg-danger-600/10">
              <div className="flex justify-between items-start mb-2">
                <div>
                  <h4 className="font-bold text-red-900 dark:text-red-200">Ticket for Project: {dispute.project?.title}</h4>
                  <p className="text-sm text-red-800 dark:text-red-300 font-medium">Opened by: {dispute.creatorName}</p>
                </div>
                <span className="text-xs bg-red-200 dark:bg-danger-600/25 text-red-900 dark:text-red-200 px-2 py-1 rounded-full font-bold whitespace-nowrap">Needs Resolution</span>
              </div>
              <p className="text-sm text-red-800 dark:text-red-200 bg-white dark:bg-dark-surface p-3 rounded border border-red-100 dark:border-danger-500/25 my-3 break-words">
                <span className="font-semibold">Reason:</span> {dispute.reason}
              </p>
              
              <div className="mt-4 pt-4 border-t border-red-200 dark:border-danger-500/30">
                {resolvingId === dispute._id ? (
                  <div className="space-y-3">
                    <label className="block text-sm font-medium text-red-900 dark:text-red-200">Admin Resolution Notes:</label>
                    <textarea 
                      rows={2}
                      value={resolutionNotes}
                      onChange={(e) => setResolutionNotes(e.target.value)}
                      placeholder="Explain the ruling (visible in logs)..."
                      className="w-full px-3 py-2 border border-gray-300 dark:border-dark-border rounded-md bg-white dark:bg-dark-surface text-gray-900 dark:text-white"
                    />
                    <div className="flex flex-wrap justify-end gap-2">
                      <button onClick={() => setResolvingId(null)} className="px-3 py-1.5 text-sm text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-dark-surface-2 rounded">Cancel</button>
                      <button onClick={() => handleResolve(dispute._id, "resolved_refund")} className="px-3 py-1.5 text-sm bg-yellow-600 text-white rounded hover:bg-yellow-700">Refund Client</button>
                      <button onClick={() => handleResolve(dispute._id, "resolved_release")} className="px-3 py-1.5 text-sm bg-green-600 text-white rounded hover:bg-green-700">Release to Freelancer</button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap justify-end gap-3">
                    <button 
                      className="text-sm font-medium text-accent underline underline-offset-2 hover:text-accent-700 dark:text-accent-300" 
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
                      Chat with User
                    </button>
                    <button onClick={() => setResolvingId(dispute._id)} className="bg-red-600 text-white px-4 py-2 rounded text-sm font-medium hover:bg-red-700">Resolve Ticket</button>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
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
    <div className="bg-white dark:bg-dark-surface rounded-lg shadow-sm overflow-hidden">
      <div className="px-4 py-5 sm:px-6 border-b border-gray-200 dark:border-dark-border">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <h3 className="text-lg leading-6 font-medium text-gray-900 dark:text-white">Activity Logs</h3>
          
          {/* Filters */}
          <div className="flex flex-wrap gap-3">
            <select
              value={filterAction}
              onChange={(e) => setFilterAction(e.target.value)}
              className="text-sm border border-gray-300 dark:border-dark-border rounded-md shadow-sm focus:ring-ink-500 focus:border-ink-500"
            >
              <option value="">All Actions</option>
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
              className="text-sm border border-gray-300 dark:border-dark-border rounded-md shadow-sm focus:ring-ink-500 focus:border-ink-500"
            />

            <input
              type="text"
              placeholder="Search by Name"
              value={filterPerformerName}
              onChange={(e) => setFilterPerformerName(e.target.value)}
              className="text-sm px-2 border border-gray-300 dark:border-dark-border rounded-md shadow-sm focus:ring-ink-500 focus:border-ink-500 w-48"
            />

            {(filterAction || filterDate || filterPerformerName) && (
              <button
                onClick={clearFilters}
                className="text-sm text-gray-500 dark:text-gray-400 hover:text-gray-700 px-2 py-1"
              >
                Clear
              </button>
            )}
          </div>
        </div>
      </div>
      
      {logs === undefined ? (
        <div className="p-12 text-center">
          <div className="animate-spin rounded-full h-6 w-6 border-2 border-ink-300 border-t-ink-900 dark:border-dark-border dark:border-t-ink-100 mx-auto mb-4"></div>
          <p className="text-gray-600 dark:text-gray-300">Loading activity logs...</p>
        </div>
      ) : logs.length === 0 ? (
        <div className="p-12 text-center">
          <div className="font-mono text-[11px] uppercase tracking-[0.18em] text-gray-400 dark:text-gray-500 mb-3">No entries</div>
          <h3 className="text-lg font-medium text-gray-900 dark:text-white">No logs found</h3>
          <p className="text-gray-600 dark:text-gray-300">Try adjusting your filters.</p>
        </div>
      ) : (
      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-gray-200">
          <thead className="bg-gray-50 dark:bg-dark-surface-2">
            <tr>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">Time</th>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">Action</th>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">Performed By</th>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">Details</th>
            </tr>
          </thead>
          <tbody className="bg-white dark:bg-dark-surface divide-y divide-gray-200">
            {logs.map((log: any) => (
              <tr key={log._id} className="hover:bg-gray-50">
                <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500 dark:text-gray-400">
                  {new Date(log.timestamp).toLocaleString()}
                </td>
                <td className="px-6 py-4 whitespace-nowrap">
                  <span className={`px-2 inline-flex text-xs leading-5 font-semibold rounded-full 
                    ${log.action.includes("Approved") ? "bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300" : 
                      log.action.includes("Rejected") ? "bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300" : 
                      "bg-ink-100 text-ink-700 dark:bg-dark-surface-2 dark:text-ink-200"}`}>
                    {log.action}
                  </span>
                </td>
                <td className="px-6 py-4 whitespace-nowrap">
                  <div className="text-sm font-medium text-gray-900 dark:text-white">{log.performerName}</div>
                  <div className="text-sm text-gray-500 dark:text-gray-400">{log.performerEmail}</div>
                </td>
                <td className="px-6 py-4 text-sm text-gray-500 dark:text-gray-400 max-w-md truncate" title={log.details}>
                  {log.details}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      )}
    </div>
  );
}
