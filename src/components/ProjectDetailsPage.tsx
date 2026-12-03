import { useState } from "react";
import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { useParams, Link, useNavigate } from "react-router-dom";
import { Id } from "../../convex/_generated/dataModel";
import { Helmet } from "react-helmet-async";
import { sanitizeText } from "@/lib/sanitize";
import { ArrowLeft, Star, CreditCard, CalendarDays } from "lucide-react";
import { toast } from "sonner";

export function ProjectDetailsPage() {
  const { projectId } = useParams<{ projectId: Id<"projectRequests"> }>();
  const [isChatOpen] = useState(false);
  const [, setShowAllReviewsModal] = useState(false);
  const navigate = useNavigate();

  const project = useQuery(
    api.projects.getProjectById,
    projectId ? { projectId } : "skip"
  );

  const clientData = useQuery(
    api.projects.getClientPublicProfile,
    project?.clientId ? { userId: project.clientId } : "skip"
  );

  const profile = useQuery(api.profiles.getCurrentProfile);

  const handleApplyClick = (e: React.MouseEvent) => {
    if (profile && profile.userType === "freelancer" && !profile.isVerified) {
      e.preventDefault();
      toast.error("You must verify your account before applying for projects.");
      navigate("/dashboard", { state: { activeTab: "verification" } });
    }
  };

  if (project === undefined) {
    return (
      <div className="flex h-screen items-center justify-center bg-[#F7F5EF] dark:bg-dark-bg">
        <div className="h-6 w-6 animate-spin rounded-full border-2 border-ink-200 border-t-ink-900 dark:border-dark-border dark:border-t-ink-100" />
      </div>
    );
  }

  if (project === null) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-[#F7F5EF] px-4 text-center dark:bg-dark-bg">
        <p className="text-[0.9375rem] text-ink-600 dark:text-ink-300">Project not found.</p>
        <Link to="/dashboard" className="btn-secondary">Back to dashboard</Link>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-[#F7F5EF] dark:bg-dark-bg">
      <Helmet>
        <title>{project.title} - Freelance Project for Students | CollegeGig</title>
        <meta name="description" content={`Apply for: ${project.title}. ${project.description?.substring(0, 150)}... Perfect for college students freelancing in India.`} />
        <meta name="keywords" content="freelancers for college projects, college students freelancing India" />
      </Helmet>

      {/* Header with Back Button */}
      <header className="sticky top-0 z-10 border-b border-ink-200 bg-[#F7F5EF]/92 backdrop-blur-md dark:border-dark-border dark:bg-dark-bg/92">
        <div className="mx-auto flex max-w-5xl items-center px-4 py-3 sm:px-6 lg:px-8">
          <button
            onClick={() => navigate(-1)}
            className="btn-ghost btn-sm -ml-3"
          >
            <ArrowLeft className="h-4 w-4" strokeWidth={1.75} />
            Back
          </button>
          <span className="ml-auto font-display text-[1.05rem] text-ink-900 dark:text-ink-50">
            Project brief
          </span>
        </div>
      </header>

      {/* Main Content */}
      <main className={`w-full flex-1 transition-all duration-300 ease-in-out ${isChatOpen ? 'mr-80' : 'mr-0'}`}>
        <div className="mx-auto max-w-5xl p-4 sm:p-6 lg:px-8 lg:py-9">
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
            {/* Left Column - Project Details */}
            <div className="space-y-5 lg:col-span-2">
              <article className="card p-5 sm:p-7">
                <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-500 dark:text-ink-400">
                  {project.category || "Project"} · Posted {new Date(project._creationTime).toLocaleDateString()}
                </p>
                <h1 className="mt-2.5 font-display text-[1.9rem] leading-[1.15] text-ink-900 dark:text-ink-50 sm:text-[2.15rem]">
                  {project.title}
                </h1>

                <div className="mt-6 border-t border-ink-200 pt-6 dark:border-dark-border">
                  <h2 className="section-title mb-3">Project description</h2>
                  <p className="whitespace-pre-wrap text-[0.9375rem] leading-relaxed text-ink-600 dark:text-ink-300">
                    {sanitizeText(project.description)}
                  </p>
                </div>

                <div className="mt-6 flex items-center gap-3 rounded-md border border-ink-200 bg-ink-50 px-4 py-3 dark:border-dark-border dark:bg-dark-surface-2">
                  <CalendarDays className="h-4 w-4 shrink-0 text-ink-500 dark:text-ink-400" strokeWidth={1.75} />
                  <div>
                    <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-500 dark:text-ink-400">Deadline</p>
                    <p className="text-[0.875rem] font-medium text-ink-900 dark:text-ink-100">
                      {new Date(project.deadline).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })}
                    </p>
                  </div>
                </div>

                <div className="mt-6 border-t border-ink-200 pt-6 dark:border-dark-border">
                  <h3 className="section-title mb-2.5">Required skills</h3>
                  <div className="flex flex-wrap gap-1.5">
                    {project.skills.map(skill => (
                      <span key={skill} className="chip">{skill}</span>
                    ))}
                  </div>
                </div>
              </article>
            </div>

            {/* Right Column - Client Details & Actions */}
            <div className="space-y-5 self-start lg:sticky lg:top-24">
              <div className="card p-5">
                <h3 className="section-title mb-4">About the client</h3>
                {project.client ? (
                  <>
                    <div className="mb-5 flex items-center gap-3">
                      {project.client.profilePictureUrl ? (
                        <img src={project.client.profilePictureUrl} alt="Client" className="h-11 w-11 rounded-full border border-ink-200 object-cover dark:border-dark-border" />
                      ) : (
                        <div className="flex h-11 w-11 items-center justify-center rounded-full bg-ink-100 text-[0.875rem] font-semibold text-ink-700 dark:bg-dark-surface-2 dark:text-ink-100">
                          {project.client.firstName[0]}{project.client.lastName[0]}
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="truncate text-[0.9375rem] font-semibold text-ink-900 dark:text-ink-50">{project.client.firstName} {project.client.lastName}</p>
                        <p className="truncate text-[0.75rem] text-ink-500 dark:text-ink-400">{project.client.identity || "Client"}</p>
                      </div>
                    </div>

                    <dl className="mb-6 space-y-2.5 text-[0.8125rem]">
                      <div className="flex items-center justify-between gap-4">
                        <dt className="text-ink-500 dark:text-ink-400">Average rating</dt>
                        <dd className="flex items-center gap-1.5 font-medium text-ink-900 dark:text-ink-100">
                          {project.client.averageRating ? project.client.averageRating.toFixed(1) : "New"}
                          <Star className="h-3.5 w-3.5 fill-current text-yellow-500" />
                          {project.client.totalReviews > 0 && <span className="text-[0.75rem] font-normal text-ink-500 dark:text-ink-400">({project.client.totalReviews})</span>}
                        </dd>
                      </div>

                      {clientData !== undefined && (
                        <>
                          <div className="flex items-center justify-between gap-4">
                            <dt className="text-ink-500 dark:text-ink-400">Projects posted</dt>
                            <dd className="font-medium text-ink-900 dark:text-ink-100">{clientData?.postedProjectsCount || 0}</dd>
                          </div>
                          <div className="flex items-center justify-between gap-4">
                            <dt className="text-ink-500 dark:text-ink-400">Completed hires</dt>
                            <dd className="font-medium text-ink-900 dark:text-ink-100">{clientData?.completedHiresCount || 0}</dd>
                          </div>
                        </>
                      )}

                      {project.client.company && (
                        <div className="flex items-center justify-between gap-4 border-t border-ink-200 pt-2.5 dark:border-dark-border">
                          <dt className="text-ink-500 dark:text-ink-400">Company</dt>
                          <dd className="truncate text-right font-medium text-ink-900 dark:text-ink-100">{project.client.company}</dd>
                        </div>
                      )}
                      {project.client.industry && (
                        <div className="flex items-center justify-between gap-4">
                          <dt className="text-ink-500 dark:text-ink-400">Industry</dt>
                          <dd className="truncate text-right font-medium text-ink-900 dark:text-ink-100">{project.client.industry}</dd>
                        </div>
                      )}
                      {project.client.teamSize && (
                        <div className="flex items-center justify-between gap-4">
                          <dt className="text-ink-500 dark:text-ink-400">Team size</dt>
                          <dd className="truncate text-right font-medium text-ink-900 dark:text-ink-100">{project.client.teamSize}</dd>
                        </div>
                      )}
                      {project.client.preferredCommunication && (
                        <div className="flex items-center justify-between gap-4">
                          <dt className="text-ink-500 dark:text-ink-400">Communication</dt>
                          <dd className="truncate text-right font-medium text-ink-900 dark:text-ink-100">{project.client.preferredCommunication}</dd>
                        </div>
                      )}

                      {project.client.hiringPreferences && project.client.hiringPreferences.length > 0 && (
                        <div className="flex flex-col gap-2 border-t border-ink-200 pt-2.5 dark:border-dark-border">
                          <dt className="text-ink-500 dark:text-ink-400">Hiring preferences</dt>
                          <dd className="flex flex-wrap gap-1">
                            {project.client.hiringPreferences.map((pref: string) => (
                              <span key={pref} className="chip">{pref}</span>
                            ))}
                          </dd>
                        </div>
                      )}

                      {(project.client.website || project.client.linkedin) && (
                        <div className="mt-1 flex gap-4 border-t border-ink-200 pt-2.5 dark:border-dark-border">
                          {project.client.website && (
                            <a href={project.client.website.startsWith('http') ? project.client.website : `https://${project.client.website}`} target="_blank" rel="noopener noreferrer" className="font-medium text-accent hover:underline dark:text-[var(--color-accent)]">Website</a>
                          )}
                          {project.client.linkedin && (
                            <a href={project.client.linkedin.startsWith('http') ? project.client.linkedin : `https://${project.client.linkedin}`} target="_blank" rel="noopener noreferrer" className="font-medium text-accent hover:underline dark:text-[var(--color-accent)]">LinkedIn</a>
                          )}
                        </div>
                      )}

                      {project.client.paymentVerified && (
                        <div className="mt-1 flex items-center justify-center gap-2 rounded bg-[var(--success-bg)] p-2 font-medium text-[var(--success-fg)]">
                          <CreditCard className="h-4 w-4" strokeWidth={1.75} /> Payment verified
                        </div>
                      )}
                    </dl>
                  </>
                ) : (
                  <p className="mb-4 text-[0.8125rem] text-ink-500 dark:text-ink-400">Client profile unavailable.</p>
                )}

                {profile?.userType === "client" ? (
                  <div className="rounded-md border border-ink-200 bg-ink-50 p-4 text-center text-[0.8125rem] text-ink-500 dark:border-dark-border dark:bg-dark-surface-2 dark:text-ink-400">
                    <span className="font-medium text-ink-800 dark:text-ink-200">Viewing as client</span>
                    <p className="mt-1">Only freelancers can submit proposals for projects.</p>
                  </div>
                ) : (
                  <Link
                    to={`/projects/${project._id}/propose`}
                    onClick={handleApplyClick}
                    className="btn-primary btn-lg w-full"
                  >
                    Submit proposal
                  </Link>
                )}
              </div>

              {clientData && clientData.reviews && clientData.reviews.length > 0 && (
                <div className="card p-5">
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <h3 className="section-title">Recent reviews</h3>
                    <button
                      onClick={() => setShowAllReviewsModal(true)}
                      className="text-[0.75rem] font-medium text-accent hover:underline dark:text-[var(--color-accent)]"
                    >
                      View all
                    </button>
                  </div>
                  <div className="space-y-3">
                    {clientData.reviews.slice(0, 3).map((review: any) => (
                      <div key={review._id} className="border-b border-ink-200 pb-3 last:border-0 last:pb-0 dark:border-dark-border">
                        <div className="mb-1 flex items-start justify-between gap-2">
                          <span className="text-[0.8125rem] font-medium text-ink-900 dark:text-ink-50">{review.reviewerName}</span>
                          <div className="mt-0.5 flex gap-0.5">
                            {Array.from({ length: 5 }).map((_, i) => (
                              <Star key={i} className={`h-3 w-3 ${i < review.rating ? 'fill-current text-yellow-500' : 'text-ink-200 dark:text-dark-border'}`} />
                            ))}
                          </div>
                        </div>
                        <p className="mt-1 line-clamp-3 text-[0.8125rem] leading-relaxed text-ink-500 dark:text-ink-400">{sanitizeText(review.comment)}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
