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
    <div className="bg-white dark:bg-dark-surface shadow-sm rounded-lg p-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
        <h3 className="text-lg font-medium text-gray-900 dark:text-white">Users</h3>
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search name, email or college"
          className="input-field sm:max-w-xs !py-2 !text-sm"
        />
      </div>

      {users === undefined ? (
        <p className="text-gray-500 dark:text-gray-400 text-sm">Loading users…</p>
      ) : users.length === 0 ? (
        <p className="text-gray-500 dark:text-gray-400 text-sm">No users match that search.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wider text-gray-500 dark:text-gray-400 border-b border-gray-200 dark:border-dark-border">
                <th className="py-2 pr-3">Name</th>
                <th className="py-2 pr-3">Email</th>
                <th className="py-2 pr-3">Type</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">Joined</th>
                <th className="py-2">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-dark-border">
              {users.map((user) => (
                <tr key={user.profileId} className={user.isDeleted ? "opacity-50" : ""}>
                  <td className="py-2.5 pr-3 font-medium text-gray-900 dark:text-white">
                    {user.firstName} {user.lastName}
                  </td>
                  <td className="py-2.5 pr-3 text-gray-600 dark:text-gray-300">{user.email || "—"}</td>
                  <td className="py-2.5 pr-3 capitalize text-gray-600 dark:text-gray-300">
                    {user.userType}
                    {user.isAdmin && <span className="ml-1 text-ink-500">(admin)</span>}
                  </td>
                  <td className="py-2.5 pr-3">
                    {user.isSuspended ? (
                      <span className="text-red-600 font-medium">Suspended</span>
                    ) : user.isDeleted ? (
                      <span className="text-gray-500 dark:text-gray-400">Deleted</span>
                    ) : user.isVerified ? (
                      <span className="text-green-600">Verified</span>
                    ) : (
                      <span className="text-gray-500 dark:text-gray-400">Active</span>
                    )}
                  </td>
                  <td className="py-2.5 pr-3 text-gray-500 dark:text-gray-400">
                    {new Date(user.joinedAt).toLocaleDateString()}
                  </td>
                  <td className="py-2.5">
                    {!user.isAdmin && !user.isDeleted && (
                      <button
                        disabled={busyId === user.userId}
                        onClick={() => toggle(user.userId, !user.isSuspended)}
                        className={`text-xs font-medium px-3 py-1.5 rounded-lg ${
                          user.isSuspended
                            ? "bg-green-50 text-green-700 hover:bg-green-100"
                            : "bg-red-50 text-red-600 hover:bg-red-100"
                        } disabled:opacity-50`}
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
