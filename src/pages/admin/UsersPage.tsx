import { useState } from "react";
import { useQuery, useMutation } from "convex/react";
import { api } from "../../../convex/_generated/api";
import { toast } from "sonner";

/** Admin user directory: search, inspect and suspend accounts. */
export default function UsersPage() {
  const [search, setSearch] = useState("");
  const users = useQuery(api.adminOps.listUsers, { search: search || undefined });
  const setSuspended = useMutation(api.adminOps.setUserSuspended);
  const [busyId, setBusyId] = useState<string | null>(null);

  const toggle = async (userId: any, suspended: boolean) => {
    setBusyId(userId);
    try {
      await setSuspended({ userId, suspended });
      toast.success(suspended ? "User suspended." : "User reactivated.");
    } catch (err: any) {
      toast.error(err.message || "Could not update the user.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="card p-5 sm:p-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
        <h3 className="section-title">Users</h3>
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search name, email or college"
          className="input-field sm:max-w-xs !py-2 !text-sm"
        />
      </div>

      {users === undefined ? (
        <p className="text-[0.8125rem] text-ink-500 dark:text-ink-400">Loading users…</p>
      ) : users.length === 0 ? (
        <p className="text-[0.8125rem] text-ink-500 dark:text-ink-400">No users match that search.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="data-table min-w-[46rem]">
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Type</th>
                <th>Status</th>
                <th>Joined</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {users.map((user) => (
                <tr key={user.profileId} className={user.isDeleted ? "opacity-50" : ""}>
                  <td className="font-medium text-ink-900 dark:text-ink-50">
                    {user.firstName} {user.lastName}
                  </td>
                  <td>{user.email || "—"}</td>
                  <td className="capitalize">
                    {user.userType}
                    {user.isAdmin && <span className="ml-1 text-ink-500 dark:text-ink-400">(admin)</span>}
                  </td>
                  <td>
                    {user.isSuspended ? (
                      <span className="badge-danger">Suspended</span>
                    ) : user.isDeleted ? (
                      <span className="badge-neutral">Deleted</span>
                    ) : user.isVerified ? (
                      <span className="badge-success">Verified</span>
                    ) : (
                      <span className="badge-neutral">Active</span>
                    )}
                  </td>
                  <td className="whitespace-nowrap">
                    {new Date(user.joinedAt).toLocaleDateString()}
                  </td>
                  <td>
                    {!user.isAdmin && !user.isDeleted && (
                      <button
                        disabled={busyId === user.userId}
                        onClick={() => toggle(user.userId, !user.isSuspended)}
                        className={`btn-secondary btn-sm ${user.isSuspended ? "" : "text-[var(--danger-fg)]"}`}
                      >
                        {busyId === user.userId
                          ? "…"
                          : user.isSuspended
                            ? "Reactivate"
                            : "Suspend"}
                      </button>
                    )}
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
