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
    return <p className="text-[0.8125rem] text-ink-500 dark:text-ink-400">Loading moderation queue…</p>;
  }

  return (
    <div className="space-y-6">
      <section className="card p-5 sm:p-6">
        <h3 className="section-title mb-4">
          Gigs <span className="text-ink-500 dark:text-ink-400">({queue.gigs.length})</span>
        </h3>
        {queue.gigs.length === 0 ? (
          <p className="text-[0.8125rem] text-ink-500 dark:text-ink-400">No gigs yet.</p>
        ) : (
          <div className="space-y-3">
            {queue.gigs.map((gig) => (
              <div
                key={gig._id}
                className="flex flex-wrap items-start justify-between gap-3 rounded-md border border-ink-200 p-4 dark:border-dark-border"
              >
                <div className="min-w-0">
                  <p className="truncate text-[0.875rem] font-semibold text-ink-900 dark:text-ink-50">{gig.title}</p>
                  <p className="mt-0.5 text-[0.75rem] text-ink-500 dark:text-ink-400">
                    {gig.freelancerName} · {gig.category} · ₹
                    {gig.basePrice.toLocaleString("en-IN")} · {gig.deliveryTime} day delivery
                  </p>
                  <p className="mt-1 line-clamp-2 text-[0.75rem] leading-relaxed text-ink-500 dark:text-ink-400">{gig.description}</p>
                </div>
                <div className="flex items-center gap-2">
                  <span className={gig.isActive ? "badge-success" : "badge-neutral"}>
                    {gig.isActive ? "Live" : "Paused"}
                  </span>
                  <button
                    disabled={busy === gig._id}
                    onClick={() => toggle(gig._id, !gig.isActive)}
                    className="btn-secondary btn-sm"
                  >
                    {gig.isActive ? "Pause" : "Approve"}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="card p-5 sm:p-6">
        <h3 className="section-title mb-4">
          Recent projects <span className="text-ink-500 dark:text-ink-400">({queue.projects.length})</span>
        </h3>
        {queue.projects.length === 0 ? (
          <p className="text-[0.8125rem] text-ink-500 dark:text-ink-400">No projects yet.</p>
        ) : (
          <div className="space-y-3">
            {queue.projects.slice(0, 25).map((project) => (
              <div
                key={project._id}
                className="rounded-md border border-ink-200 p-4 dark:border-dark-border"
              >
                <div className="flex items-center justify-between gap-3">
                  <p className="truncate text-[0.875rem] font-semibold text-ink-900 dark:text-ink-50">
                    {project.title}
                  </p>
                  <span className="badge-neutral">
                    {project.status}
                  </span>
                </div>
                <p className="mt-1 line-clamp-2 text-[0.75rem] leading-relaxed text-ink-500 dark:text-ink-400">{project.description}</p>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
