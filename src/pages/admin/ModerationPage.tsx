import { useState } from "react";
import { useQuery, useMutation } from "convex/react";
import { api } from "../../../convex/_generated/api";
import { toast } from "sonner";

/** Admin moderation queue for gigs and recently posted projects. */
export default function ModerationPage() {
  const queue = useQuery(api.adminOps.getModerationQueue);
  const setGigActive = useMutation(api.adminOps.setGigActive);
  const [busy, setBusy] = useState<string | null>(null);

  const toggle = async (gigId: any, isActive: boolean) => {
    setBusy(gigId);
    try {
      await setGigActive({ gigId, isActive });
      toast.success(isActive ? "Gig is live." : "Gig paused.");
    } catch (err: any) {
      toast.error(err.message || "Could not update the gig.");
    } finally {
      setBusy(null);
    }
  };

  if (queue === undefined) {
    return <p className="text-gray-500 dark:text-gray-400 text-sm">Loading moderation queue…</p>;
  }

  return (
    <div className="space-y-6">
      <section className="bg-white dark:bg-dark-surface shadow-sm rounded-lg p-6">
        <h3 className="text-lg font-medium text-gray-900 dark:text-white mb-4">
          Gigs ({queue.gigs.length})
        </h3>
        {queue.gigs.length === 0 ? (
          <p className="text-gray-500 dark:text-gray-400 text-sm">No gigs yet.</p>
        ) : (
          <div className="space-y-3">
            {queue.gigs.map((gig) => (
              <div
                key={gig._id}
                className="flex flex-wrap items-start justify-between gap-3 border border-gray-200 dark:border-dark-border rounded-lg p-4"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-gray-900 dark:text-white truncate">{gig.title}</p>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                    {gig.freelancerName} · {gig.category} · ₹
                    {gig.basePrice.toLocaleString("en-IN")} · {gig.deliveryTime} day delivery
                  </p>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 line-clamp-2">{gig.description}</p>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`text-xs font-semibold px-2.5 py-1 rounded-full ${
                      gig.isActive
                        ? "bg-green-100 text-green-700"
                        : "bg-gray-100 text-gray-600"
                    }`}
                  >
                    {gig.isActive ? "Live" : "Paused"}
                  </span>
                  <button
                    disabled={busy === gig._id}
                    onClick={() => toggle(gig._id, !gig.isActive)}
                    className="text-xs font-medium px-3 py-1.5 rounded-lg bg-gray-100 dark:bg-dark-surface-2 text-gray-700 dark:text-gray-200 hover:bg-gray-200 disabled:opacity-50"
                  >
                    {gig.isActive ? "Pause" : "Approve"}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="bg-white dark:bg-dark-surface shadow-sm rounded-lg p-6">
        <h3 className="text-lg font-medium text-gray-900 dark:text-white mb-4">
          Recent projects ({queue.projects.length})
        </h3>
        {queue.projects.length === 0 ? (
          <p className="text-gray-500 dark:text-gray-400 text-sm">No projects yet.</p>
        ) : (
          <div className="space-y-3">
            {queue.projects.slice(0, 25).map((project) => (
              <div
                key={project._id}
                className="border border-gray-200 dark:border-dark-border rounded-lg p-4"
              >
                <div className="flex items-center justify-between gap-3">
                  <p className="font-semibold text-gray-900 dark:text-white truncate">
                    {project.title}
                  </p>
                  <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-gray-100 dark:bg-dark-surface-2 text-gray-600 dark:text-gray-300">
                    {project.status}
                  </span>
                </div>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 line-clamp-2">{project.description}</p>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
