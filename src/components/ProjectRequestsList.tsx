import { usePaginatedQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { Link } from "react-router-dom";
import { track } from "../lib/analytics";
import { useInfiniteScroll } from "@/hooks/useInfiniteScroll";

export function ProjectRequestsList() {
  const { results: projectRequests, status, loadMore } = usePaginatedQuery(
    api.projectRequests.getOpenProjectRequests,
    {},
    { initialNumItems: 20 }
  );

  const loadMoreRef = useInfiniteScroll(loadMore, status, 20);

  if (projectRequests === undefined && status === "LoadingFirstPage") {
    return <div className="text-[0.875rem] text-ink-500 dark:text-ink-400">Loading project requests…</div>;
  }

  return (
    <section className="card">
      <div className="border-b border-ink-200 px-5 py-4 dark:border-dark-border">
        <h2 className="section-title">Available project requests</h2>
        <p className="section-note mt-0.5">Open briefs from clients looking for student talent.</p>
      </div>

      {!projectRequests || projectRequests.length === 0 ? (
        <div className="p-4 sm:p-5">
          <div className="empty-state">
            <h3 className="text-[0.9375rem] font-semibold text-ink-900 dark:text-ink-50">No open requests</h3>
            <p className="section-note mt-1">There are no open project requests at the moment. Check back later.</p>
          </div>
        </div>
      ) : (
        <>
          <ul className="divide-y divide-ink-200 dark:divide-dark-border">
            {projectRequests.map((req) => (
              <li key={req._id} className="px-5 py-4">
                <div className="flex flex-col justify-between gap-4 sm:flex-row">
                  <div className="min-w-0">
                    <h3 className="text-[0.9375rem] font-semibold text-ink-900 dark:text-ink-50">
                      <Link to={`/projects/${req._id}`} className="transition-colors hover:text-accent">
                        {req.title}
                      </Link>
                    </h3>
                    <p className="mt-1 line-clamp-2 text-[0.8125rem] leading-relaxed text-ink-500 dark:text-ink-400">
                      {req.description}
                    </p>
                    <div className="mt-2 flex items-center gap-4 font-mono text-[10px] uppercase tracking-[0.1em] text-ink-500 dark:text-ink-400">
                      <span>By {req.clientName}</span>
                    </div>
                  </div>
                  <div className="flex flex-shrink-0 flex-col gap-2 sm:items-end">
                    <Link
                      to={`/projects/${req._id}`}
                      onClick={() => track("clicked_submit_proposal_start", { projectId: req._id })}
                      className="btn-primary sm:min-w-[9.5rem]"
                    >
                      Submit proposal
                    </Link>
                    <button className="btn-secondary sm:min-w-[9.5rem]">
                      Chat with client
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
          {(status === "CanLoadMore" || status === "LoadingMore") && (
            <div ref={loadMoreRef} className="flex justify-center px-5 py-5">
              <div className="h-5 w-5 animate-spin rounded-full border-2 border-ink-200 border-t-ink-900 dark:border-dark-border dark:border-t-ink-100" />
            </div>
          )}
        </>
      )}
    </section>
  );
}
