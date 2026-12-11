import { useState, useRef, Suspense, lazy } from "react";
import { analyticsEvents, trackWhenSucceeded } from "../lib/analyticsEvents";
import { DisputeNotice } from "./DisputeNotice";
import { 
  Clock, 
  CheckCircle2, 
  AlertTriangle, 
  X, 
  Star, 
  ClipboardList, 
  Inbox, 
  MessageSquare, 
  Trophy, 
  Briefcase, 
  TrendingUp, 
  Lock, 
  Package, 
  Eye, 
  IndianRupee,
  Search,
  Plus,
  ArrowRight,
  TrendingDown,
  XCircle,
  HelpCircle,
  ExternalLink,
  ImageIcon,
  Upload,
  Loader2
} from "lucide-react";
import { useQuery, useMutation, usePaginatedQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { Id } from "../../convex/_generated/dataModel";
import { toast } from "sonner";
import { VerificationUpload } from "./VerificationUpload";
import { OrderActionButtons } from "./OrderActionButtons";
import { useNavigate } from "react-router-dom";
import { compressImage } from "@/lib/imageUtils";
import LoadingState from "./LoadingState";
import { useImageUpload } from "../hooks/useImageUpload";

function useStorage(fileRef: any): string | null {
  if (!fileRef) return null;
  if (typeof fileRef === "string") return fileRef;
  if (typeof fileRef === "object") {
    if (typeof fileRef.url === "string") return fileRef.url;
    if (typeof fileRef.path === "string") return fileRef.path;
    if (typeof (fileRef as any).filename === "string") return (fileRef as any).filename;
  }
  return null;
}

interface FreelancerDashboardProps {
  profile: any;
  activeTab: string;
  onOpenSupport?: (orderId?: string, projectId?: string) => void;
  /** Sends the freelancer to Account Settings → Payouts (ConnectRazorpay). */
  onOpenPayoutSetup?: () => void;
}

export function FreelancerDashboard({
  profile,
  activeTab,
  onOpenSupport,
  onOpenPayoutSetup,
}: FreelancerDashboardProps) {
  const navigate = useNavigate();
  const myGigs = useQuery(api.gigs.getMyGigs);
  const { 
    results: myOrdersResults, 
    status: ordersStatus, 
    loadMore: loadMoreOrders 
  } = usePaginatedQuery(
    (api as any).projects.getMyFreelancerOrders, 
    {}, 
    { initialNumItems: 20 }
  );
  const myOrders = myOrdersResults;
  const [showCreateGig, setShowCreateGig] = useState(false);
  const [editingGig, setEditingGig] = useState<any | null>(null);
  const [reviewOrderId, setReviewOrderId] = useState<string | null>(null);
  const [viewOrder, setViewOrder] = useState<any | null>(null);
  
  const recommendedProjects = useQuery(api.recommendations.getRecommendedProjects);
  const categories = useQuery(api.categories.getCategories);
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("");
  const [showProfilePhotoModal, setShowProfilePhotoModal] = useState(false);

  // Profile Picture Upload
  const generateUploadUrl = useMutation((api as any).profiles.generateUploadUrl);
  const updateProfile = useMutation((api as any).profiles.updateProfile);
  const validateUpload = useMutation(api.storage.validateUpload);
  const toggleGigStatus = useMutation(api.gigs.toggleGigStatus);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleDispute = (orderId: string, projectId?: string) => {
    if (onOpenSupport) {
      onOpenSupport(orderId, projectId);
    }
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Validate file size (max 5MB for profile pictures)
    const MAX_PROFILE_PIC_SIZE = 5 * 1024 * 1024;
    if (file.size > MAX_PROFILE_PIC_SIZE) {
      toast.error("Profile picture must be smaller than 5MB.");
      e.target.value = "";
      return;
    }

    try {
      const compressedFile = await compressImage(file, 800, 800, 0.8);
      const postUrl = await generateUploadUrl();
      const result = await fetch(postUrl, {
        method: "POST",
        headers: { "Content-Type": compressedFile.type },
        body: compressedFile,
      });
      const { storageId } = await result.json();
      const validatedId = await validateUpload({
        storageId,
        category: "profile_image",
      });
      await updateProfile({ profilePicture: validatedId });
      toast.success("Profile picture updated!");
    } catch (error: any) {
      console.error(error);
      toast.error(error.message || "Failed to upload image. Please try again.");
    }
  };

  const filteredProjects = (recommendedProjects || []).filter((project) => {
    // Filter by category first
    if (selectedCategory && project.category !== selectedCategory) {
      return false;
    }

    const term = searchTerm.toLowerCase();
    if (!term) return true;

    return (
      (project.title || "").toLowerCase().includes(term) ||
      (project.description || "").toLowerCase().includes(term) ||
      (project.category || "").toLowerCase().includes(term) ||
      (project.skills || []).some((skill: string) => skill.toLowerCase().includes(term))
    );
  });

  const completedOrders = myOrders ? myOrders.filter((o: any) => o.status === 'completed') : [];
  const totalEarnings = completedOrders.reduce((sum: number, o: any) => sum + (o.freelancerPayout || Math.round(o.price * 0.9)), 0);
  const thisMonthEarnings = completedOrders.filter((o: any) => {
    const completedAt = o.completedAt || o._creationTime;
    return new Date(completedAt).getMonth() === new Date().getMonth() &&
           new Date(completedAt).getFullYear() === new Date().getFullYear();
  }).reduce((sum: number, o: any) => sum + (o.freelancerPayout || Math.round(o.price * 0.9)), 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="page-title">
            {activeTab === "gigs" && "My gigs"}
            {activeTab === "orders" && "Orders"}
            {activeTab === "find-work" && "Find work"}
            {activeTab === "earnings" && "Earnings"}
          </h1>
          <p className="page-subtitle">
            {activeTab === "gigs" && "Manage your service offerings"}
            {activeTab === "orders" && "Track your active and completed orders"}
            {activeTab === "find-work" && "Projects recommended for you based on your skills"}
            {activeTab === "earnings" && "Track your income and payouts"}
          </p>
        </div>

        {activeTab === "gigs" && profile.isVerified && (
          <button
            onClick={() => setShowCreateGig(true)}
            className="btn-primary"
          >
            <Plus className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
            Create gig
          </button>
        )}
      </div>

      {activeTab === "gigs" && (
        <>
          {/* Verification Status */}
          {!profile.isVerified && <VerificationUpload profile={profile} />}

          {/* Payout readiness: without it every gig below is unbookable. */}
          {!profile.isPayoutReady && (
            <div className="alert-warning mb-4">
              <p>
                <strong className="font-semibold">Payouts are not set up yet.</strong>{" "}
                Clients cannot hire you until Razorpay activates your bank
                details, so these gigs stay visible but unbookable.
              </p>
              <button
                type="button"
                onClick={onOpenPayoutSetup}
                className="btn-sm btn-secondary self-start border-[var(--warning-bd)] bg-transparent text-[var(--warning-fg)] hover:bg-[var(--warning-bg)] sm:self-auto"
              >
                Set up payouts
              </button>
            </div>
          )}

          {(showCreateGig || editingGig) && (
            <CreateGigForm
              gigToEdit={editingGig}
              onClose={() => { setShowCreateGig(false); setEditingGig(null); }}
            />
          )}

          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
            {myGigs === undefined ? (
              <div className="col-span-full">
                <LoadingState message="Loading your gigs..." />
              </div>
            ) : myGigs.length === 0 ? (
              <div className="col-span-full">
                <div className="empty-state">
                  <div className="empty-state-icon">
                    <Briefcase className="h-5 w-5" strokeWidth={1.75} />
                  </div>
                  <h3 className="text-[0.9375rem] font-semibold text-ink-900 dark:text-ink-50">No gigs yet</h3>
                  <p className="section-note mt-1 max-w-sm">
                    {profile.isVerified
                      ? "Create your first gig to start earning."
                      : "Complete verification to start creating gigs."
                    }
                  </p>
                </div>
              </div>
            ) : (
              myGigs.map((gig) => (
                <div key={gig._id} className="card overflow-hidden">
                  {/* Gig image or placeholder */}
                  {gig.images && gig.images.length > 0 ? (
                    <div className="flex h-32 w-full items-center justify-center bg-ink-100 dark:bg-dark-surface-2">
                      <span className="text-[0.75rem] text-ink-500 dark:text-ink-400">Image</span>
                    </div>
                  ) : (
                    <div className="flex h-32 w-full flex-col items-center justify-center border-b border-ink-200 bg-ink-50 dark:border-dark-border dark:bg-dark-surface-2">
                      <Briefcase className="mb-1 h-6 w-6 text-ink-500 dark:text-ink-400" strokeWidth={1.5} />
                      <span className="text-[0.75rem] text-ink-500 dark:text-ink-400">No image added</span>
                    </div>
                  )}
                  <div className="p-5">
                  <div className="mb-2 flex items-start justify-between gap-2">
                    <h3 className="text-[0.9375rem] font-semibold text-ink-900 dark:text-ink-50">{gig.title}</h3>
                    <span className={gig.isActive ? "badge-success" : "badge-neutral"}>
                      {gig.isActive ? "Active" : "Inactive"}
                    </span>
                  </div>

                  <p className="mb-4 line-clamp-3 text-[0.8125rem] leading-relaxed text-ink-500 dark:text-ink-400">{gig.description}</p>

                  <dl className="space-y-1.5 text-[0.8125rem]">
                    <div className="flex justify-between gap-4">
                      <dt className="text-ink-500 dark:text-ink-400">Price</dt>
                      <dd className="font-medium text-ink-900 dark:text-ink-100">₹{gig.basePrice}</dd>
                    </div>
                    <div className="flex justify-between gap-4">
                      <dt className="text-ink-500 dark:text-ink-400">Orders</dt>
                      <dd className="font-medium text-ink-900 dark:text-ink-100">{gig.totalOrders}</dd>
                    </div>
                    <div className="flex justify-between gap-4">
                      <dt className="text-ink-500 dark:text-ink-400">Delivery</dt>
                      <dd className="font-medium text-ink-900 dark:text-ink-100">{gig.deliveryTime} days</dd>
                    </div>
                  </dl>

                  <div className="mt-4 flex gap-2 border-t border-ink-200 pt-4 dark:border-dark-border">
                    <button
                      onClick={() => setEditingGig(gig)}
                      className="btn-primary btn-sm flex-1"
                    >
                      Edit
                    </button>
                    <button
                      onClick={async () => {
                        try {
                          const newStatus = await toggleGigStatus({ gigId: gig._id });
                          toast.success(newStatus ? "Gig activated!" : "Gig paused.");
                        } catch (err: any) {
                          toast.error(err.message || "Failed to update gig status.");
                        }
                      }}
                      className="btn-secondary btn-sm flex-1"
                    >
                      {gig.isActive ? "Pause" : "Activate"}
                    </button>
                  </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </>
      )}

      {activeTab === "orders" && (
        ordersStatus === "LoadingFirstPage" ? (
          <LoadingState message="Loading your orders..." />
        ) : myOrders.length === 0 ? (
          <div className="empty-state">
            <div className="empty-state-icon">
              <ClipboardList className="h-5 w-5" strokeWidth={1.75} />
            </div>
            <h3 className="text-[0.9375rem] font-semibold text-ink-900 dark:text-ink-50">No orders yet</h3>
            <p className="section-note mt-1">Orders will appear here when clients hire you.</p>
          </div>
        ) : (
          <>
            <div className="space-y-4">
            {myOrders.map((order: any) => (
              <div key={order._id} className="card p-5 sm:p-6">
                <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="mb-1 break-words text-[1.0625rem] font-semibold text-ink-900 dark:text-ink-50">{order.title}</h3>
                    {order.client && (
                      <p className="text-[0.8125rem] text-ink-500 dark:text-ink-400">Client: {order.client.firstName} {order.client.lastName}</p>
                    )}
                  </div>
                  <div className="shrink-0 text-right">
                    <span className={order.status === 'completed' ? 'badge-success' : order.status === 'disputed' ? 'badge-danger' : 'badge-warning'}>{order.status}</span>
                    <p className="mt-2 text-[0.8125rem] text-ink-500 dark:text-ink-400">Price: ₹{order.price}</p>
                    <p className="mt-0.5 text-[0.8125rem] font-semibold text-[var(--success-fg)]">Payout: ₹{order.freelancerPayout || Math.round(order.price * 0.9)}</p>
                  </div>
                </div>
                <DisputeNotice dispute={order.dispute} />
                <div className="pt-1">
                  <OrderActionButtons order={order} role="freelancer" />
                </div>
                <div className="mt-4 flex flex-wrap justify-end gap-2 border-t border-ink-200 pt-4 dark:border-dark-border">
                  <button 
                    onClick={() => setViewOrder(order)}
                    className="btn-secondary btn-sm"
                  >
                    View details
                  </button>
                  {order.status !== 'completed' && order.status !== 'cancelled' && order.status !== 'disputed' && (
                    <button onClick={() => handleDispute(order._id, order.projectId)} className="btn-ghost btn-sm">
                      Contact support
                    </button>
                  )}
                  {order.status === 'completed' && !order.hasReviewed && order.orderId && (
                    <button 
                      onClick={() => setReviewOrderId(order.orderId)}
                      className="btn-primary btn-sm"
                    >
                      Leave review
                    </button>
                  )}
                  {order.status === 'completed' && order.hasReviewed && (
                    <span className="flex items-center gap-1 rounded bg-[var(--success-bg)] px-3 py-1.5 text-[0.8125rem] font-medium text-[var(--success-fg)]">
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M5 13l4 4L19 7"></path></svg>
                      Review Submitted
                    </span>
                  )}
                </div>
              </div>
            ))}
            </div>
          {ordersStatus === "CanLoadMore" && (
            <div className="flex justify-center mt-6">
              <button
                onClick={() => loadMoreOrders(20)}
                className="btn-secondary"
              >
                Load More Orders
              </button>
            </div>
          )}
          {ordersStatus === "LoadingMore" && (
            <div className="flex justify-center mt-6">
              <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-ink-500" />
            </div>
          )}
          </>
        )
      )}

      {activeTab === "find-work" && (
        <div className="space-y-6">
          <div className="flex flex-col md:flex-row gap-4">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-500 dark:text-ink-400" strokeWidth={1.75} />
              <input
                type="text"
                placeholder="Search projects by keywords or skills…"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="input-field pl-9"
                aria-label="Search projects"
              />
            </div>
            <select
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              disabled={categories === undefined}
              className="input-field min-w-[200px] md:w-auto"
              aria-label="Filter by category"
            >
              <option value="">All Categories</option>
              {(categories || []).map((category: any) => (
                <option key={category._id} value={category.name}>
                  {category.name}
                </option>
              ))}
            </select>
          </div>

          {recommendedProjects === undefined ? (
            <div className="grid gap-6 mt-6">
              <ProjectSkeleton />
              <ProjectSkeleton />
              <ProjectSkeleton />
            </div>
          ) : filteredProjects.length === 0 ? (
            <div className="empty-state">
              <div className="empty-state-icon">
                <Search className="h-5 w-5" strokeWidth={1.75} />
              </div>
              <h3 className="text-[0.9375rem] font-semibold text-ink-900 dark:text-ink-50">No matches yet</h3>
              <p className="section-note mt-1">Try adjusting your search or add more skills to your profile.</p>
            </div>
          ) : (
            <div className="grid gap-6">
              {filteredProjects.map((project) => (
                <div key={project._id} className="card p-5 transition-colors hover:border-ink-300 dark:hover:border-line-strong sm:p-6">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="text-[1.0625rem] font-semibold text-ink-900 dark:text-ink-50">{project.title}</h3>
                      <div className="mt-2 flex flex-wrap items-center gap-2 text-[0.8125rem] text-ink-500 dark:text-ink-400">
                        <span className="badge-success">
                          {Math.round(project.score)}% match
                        </span>
                        <span>Posted {new Date(project._creationTime).toLocaleDateString()}</span>
                      </div>
                    </div>
                    <button 
                      onClick={() => {
                        if (!profile.isVerified) {
                          toast.error("Please verify your account before applying for projects.", {
                            description: "Go to your dashboard → Verify Account tab to get verified.",
                            duration: 5000,
                          });
                          navigate("/dashboard?tab=verification");
                          return;
                        }
                        navigate(`/projects/${project._id}/propose`);
                      }}
                      className="btn-primary btn-sm shrink-0"
                    >
                      Apply now
                    </button>
                  </div>
                  <p className="mt-3 line-clamp-2 text-[0.8125rem] leading-relaxed text-ink-500 dark:text-ink-400">{project.description}</p>
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {project.skills.map((skill: string) => (
                      <span key={skill} className="chip">{skill}</span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === "earnings" && (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="stat-card">
              <h3 className="stat-label">Total earnings</h3>
              <p className="stat-value">₹{totalEarnings.toLocaleString()}</p>
            </div>
            <div className="stat-card">
              <h3 className="stat-label">This month</h3>
              <p className="stat-value">₹{thisMonthEarnings.toLocaleString()}</p>
            </div>
            <div className="stat-card">
              <h3 className="stat-label">Available for withdrawal</h3>
              <p className="stat-value">₹{totalEarnings.toLocaleString()}</p>
            </div>
          </div>

          {totalEarnings === 0 && (
            <div className="empty-state">
              <div className="empty-state-icon">
                <IndianRupee className="h-5 w-5" strokeWidth={1.75} />
              </div>
              <h3 className="text-[0.9375rem] font-semibold text-ink-900 dark:text-ink-50">No earnings yet</h3>
              <p className="section-note mt-1">Complete orders to start earning.</p>
            </div>
          )}

          {totalEarnings > 0 && (
            <div className="card mt-6 overflow-hidden">
              <div className="border-b border-ink-200 px-5 py-4 dark:border-dark-border">
                <h3 className="section-title">Transaction history</h3>
              </div>
              <div className="divide-y divide-ink-200 dark:divide-dark-border">
                {completedOrders.map((order: any) => (
                  <div key={order._id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 transition-colors hover:bg-ink-50/60 dark:hover:bg-dark-surface-2/50">
                    <div className="min-w-0">
                      <h4 className="mb-0.5 text-[0.875rem] font-medium text-ink-900 dark:text-ink-50">{order.title}</h4>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[0.75rem] text-ink-500 dark:text-ink-400">
                        <span>{new Date(order.completedAt || order._creationTime).toLocaleDateString()}</span>
                        {order.client && (
                          <span>Client: {order.client.firstName} {order.client.lastName}</span>
                        )}
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="text-[0.9375rem] font-semibold text-[var(--success-fg)]">+₹{order.freelancerPayout || Math.round(order.price * 0.9)}</p>
                      <p className="text-[0.75rem] text-ink-500 dark:text-ink-400">Order: ₹{order.price}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {/* Profile Photo Modal */}
      {showProfilePhotoModal && (
        <div className="modal-overlay" onClick={() => setShowProfilePhotoModal(false)}>
          <div className="modal-content max-w-sm" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Profile photo">
            <div className="modal-header items-center">
              <h3 className="text-[1.0625rem] font-semibold text-ink-900 dark:text-ink-50">Profile photo</h3>
              <button
                onClick={() => setShowProfilePhotoModal(false)}
                className="btn-icon btn-icon-sm -mr-1.5"
                aria-label="Close"
              >
                <X className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </div>
            <div className="modal-body text-center">
              <div className="mb-5 flex justify-center">
                <img 
                  src={profile.profilePictureUrl || useStorage(profile.profilePicture) || '/default-avatar.png'} 
                  alt="Profile" 
                  className="h-44 w-44 rounded-full border border-ink-200 object-cover dark:border-dark-border"
                />
              </div>
            </div>
            <div className="modal-footer">
              <button
                onClick={() => setShowProfilePhotoModal(false)}
                className="btn-secondary"
              >
                Close
              </button>
              <button
                onClick={() => {
                  fileInputRef.current?.click();
                  setShowProfilePhotoModal(false);
                }}
                className="btn-primary"
              >
                Change photo
              </button>
            </div>
          </div>
        </div>
      )}

      {reviewOrderId && (
        <ReviewModal orderId={reviewOrderId} onClose={() => setReviewOrderId(null)} />
      )}

      {viewOrder && (
        <div className="modal-overlay" onClick={() => setViewOrder(null)}>
          <div className="modal-content max-w-2xl" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Order details">
            <div className="modal-header items-center">
              <h2 className="font-display text-[1.6rem] leading-tight text-ink-900 dark:text-ink-50">Order details</h2>
              <button onClick={() => setViewOrder(null)} className="btn-icon btn-icon-sm -mr-1.5" aria-label="Close">
                <X className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </div>
            <div className="modal-body space-y-4">
              <div>
                <h3 className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-500 dark:text-ink-400">Title</h3>
                <p className="text-gray-900 dark:text-white font-semibold">{viewOrder.title}</p>
              </div>
              {viewOrder.client && (
                <div>
                  <h3 className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-500 dark:text-ink-400">Client</h3>
                  <p className="text-gray-900 dark:text-white">{viewOrder.client.firstName} {viewOrder.client.lastName}</p>
                </div>
              )}
              <div>
                <h3 className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-500 dark:text-ink-400">Description</h3>
                <p className="text-gray-700 dark:text-gray-300 whitespace-pre-wrap">{viewOrder.description}</p>
              </div>
              <div className="grid grid-cols-2 gap-4 rounded-md border border-ink-200 bg-ink-50 p-4 dark:border-dark-border dark:bg-dark-surface-2 md:grid-cols-4">
                <div>
                  <h3 className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-500 dark:text-ink-400">Total Price</h3>
                  <p className="text-gray-900 dark:text-white font-semibold">₹{viewOrder.price}</p>
                </div>
                <div>
                  <h3 className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-500 dark:text-ink-400">Platform Fee (10%)</h3>
                  <p className="font-semibold text-[var(--danger-fg)]">-₹{viewOrder.platformFee || Math.round(viewOrder.price * 0.1)}</p>
                </div>
                <div>
                  <h3 className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-500 dark:text-ink-400">Your Payout</h3>
                  <p className="font-semibold text-[var(--success-fg)]">₹{viewOrder.freelancerPayout || Math.round(viewOrder.price * 0.9)}</p>
                </div>
                <div>
                  <h3 className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-500 dark:text-ink-400">Delivery Time</h3>
                  <p className="text-gray-900 dark:text-white font-semibold">{viewOrder.deliveryTime} days</p>
                </div>
              </div>
              <div>
                <h3 className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-500 dark:text-ink-400">Status</h3>
                <div className="mt-1.5">
                  <span className={viewOrder.status === 'completed' ? 'badge-success' : viewOrder.status === 'disputed' ? 'badge-danger' : 'badge-warning'}>{viewOrder.status}</span>
                </div>
              </div>
              <DisputeNotice dispute={viewOrder.dispute} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function GigSkeleton() {
  return (
    <div className="bg-white dark:bg-dark-surface rounded-lg shadow-sm p-6 animate-pulse">
      <div className="flex justify-between items-start mb-3">
        <div className="h-5 bg-gray-200 rounded w-1/2"></div>
        <div className="h-5 bg-gray-200 rounded-full w-16"></div>
      </div>
      <div className="h-4 bg-gray-200 rounded w-full mb-2"></div>
      <div className="h-4 bg-gray-200 rounded w-full mb-2"></div>
      <div className="h-4 bg-gray-200 rounded w-3/4 mb-4"></div>
      <div className="space-y-2 mb-4">
        <div className="flex justify-between">
          <div className="h-4 bg-gray-200 rounded w-1/4"></div>
          <div className="h-4 bg-gray-200 rounded w-1/4"></div>
        </div>
        <div className="flex justify-between">
          <div className="h-4 bg-gray-200 rounded w-1/4"></div>
          <div className="h-4 bg-gray-200 rounded w-1/4"></div>
        </div>
        <div className="flex justify-between">
          <div className="h-4 bg-gray-200 rounded w-1/4"></div>
          <div className="h-4 bg-gray-200 rounded w-1/4"></div>
        </div>
      </div>
      <div className="flex space-x-2 mt-4">
        <div className="h-9 bg-gray-200 rounded w-full"></div>
        <div className="h-9 bg-gray-200 rounded w-full"></div>
      </div>
    </div>
  );
}

function OrderSkeleton() {
  return (
    <div className="bg-white dark:bg-dark-surface rounded-lg shadow-sm p-6 animate-pulse">
      <div className="flex justify-between items-start gap-3 mb-4">
        <div className="w-1/2">
          <div className="h-6 bg-gray-200 rounded w-3/4 mb-2"></div>
          <div className="h-4 bg-gray-200 rounded w-1/2"></div>
        </div>
        <div className="w-1/4 flex flex-col items-end">
          <div className="h-6 bg-gray-200 rounded-full w-24 mb-2"></div>
          <div className="h-4 bg-gray-200 rounded w-20"></div>
        </div>
      </div>
    </div>
  );
}

function ProjectSkeleton() {
  return (
    <div className="bg-white dark:bg-dark-surface rounded-lg shadow-sm p-6 border-l-4 border-gray-200 dark:border-dark-border animate-pulse">
      <div className="flex justify-between items-start">
        <div className="w-2/3">
          <div className="h-6 bg-gray-200 rounded w-3/4 mb-3"></div>
          <div className="flex gap-2 mb-3">
            <div className="h-4 bg-gray-200 rounded w-16"></div>
            <div className="h-4 bg-gray-200 rounded w-24"></div>
            <div className="h-4 bg-gray-200 rounded w-24"></div>
          </div>
        </div>
        <div className="h-9 bg-gray-200 rounded w-24"></div>
      </div>
      <div className="h-4 bg-gray-200 rounded w-full mb-2 mt-3"></div>
      <div className="h-4 bg-gray-200 rounded w-5/6 mb-4"></div>
      <div className="flex gap-2 mt-4">
        <div className="h-6 bg-gray-200 rounded w-16"></div>
        <div className="h-6 bg-gray-200 rounded w-20"></div>
        <div className="h-6 bg-gray-200 rounded w-16"></div>
      </div>
    </div>
  );
}

function ReviewModal({ orderId, onClose }: { orderId: string, onClose: () => void }) {
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submitReview = useMutation((api as any).reviews?.submitReview);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    try {
      await submitReview({ orderId, rating, comment });
      toast.success("Review submitted! It stays hidden until both parties review.");
      onClose();
    } catch (err: any) {
      toast.error(err.message || "Failed to submit review");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-content max-w-md" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Leave a review">
        <div className="modal-header items-center">
          <h2 className="text-[1.0625rem] font-semibold text-ink-900 dark:text-ink-50">Leave a review</h2>
          <button onClick={onClose} className="btn-icon btn-icon-sm -mr-1.5" aria-label="Close">
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>
        <form onSubmit={handleSubmit}>
          <div className="modal-body space-y-4">
            <div className="alert-neutral text-[0.75rem]">
              <p><strong className="font-semibold">Double-blind review.</strong> Your review stays hidden until both you and the other party have submitted feedback.</p>
            </div>
            <div className="min-w-0">
              <label className="field-label">Rating</label>
              <div className="flex gap-1.5">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button type="button" key={star} onClick={() => setRating(star)} className="rounded p-0.5 transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35">
                    <Star className={`h-7 w-7 ${rating >= star ? 'text-yellow-400 fill-current' : 'text-ink-200 dark:text-dark-border'}`} />
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="field-label">Feedback</label>
              <textarea required value={comment} onChange={(e) => setComment(e.target.value)} className="input-field h-auto py-2" rows={4} placeholder="Share your experience…" />
            </div>
          </div>
          <div className="modal-footer">
            <button type="button" onClick={onClose} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={isSubmitting} className="btn-primary">
              {isSubmitting ? "Submitting…" : "Submit review"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
function CreateGigForm({ onClose, gigToEdit }: { onClose: () => void, gigToEdit?: any | null }) {
  const isEditMode = !!gigToEdit;
  const [formData, setFormData] = useState({
    title: gigToEdit?.title || "",
    description: gigToEdit?.description || "",
    category: gigToEdit?.category || "",
    tags: gigToEdit?.tags || [] as string[],
    basePrice: gigToEdit?.basePrice || 25,
    deliveryTime: gigToEdit?.deliveryTime || 3,
  });
  const [uploadedImageIds, setUploadedImageIds] = useState<Id<"_storage">[]>(gigToEdit?.images || []);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Reuse shared upload hook — no duplicate logic
  const {
    fileInputRef: gigImageInputRef,
    isUploading: isUploadingImage,
    previewUrl: imagePreview,
    handleFileChange: handleGigImageChange,
    openFilePicker: openImagePicker,
  } = useImageUpload({
    category: "gig_image",
    maxSizeMB: 8,
    maxWidth: 1200,
    maxHeight: 900,
    quality: 0.85,
    onSuccess: (storageId) => setUploadedImageIds((prev) => [...prev, storageId]),
  });

  const categories = useQuery(api.categories.getCategories) || [];
  const createGig = useMutation(api.gigs.createGig);
  const updateGig = useMutation(api.gigs.updateGig);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    try {
      if (isEditMode) {
        await updateGig({
          gigId: gigToEdit._id,
          title: formData.title,
          description: formData.description,
          basePrice: formData.basePrice,
          deliveryTime: formData.deliveryTime,
        });
        toast.success("Gig updated successfully!");
      } else {
        await trackWhenSucceeded(
          createGig({
            title: formData.title,
            description: formData.description,
            category: formData.category,
            tags: formData.tags,
            basePrice: formData.basePrice,
            deliveryTime: formData.deliveryTime,
            images: uploadedImageIds,
          }),
          analyticsEvents.gigPosted(formData.category)
        );
        toast.success("Gig created successfully!");
      }
      onClose();
    } catch (error: any) {
      console.error(error);
      toast.error(error.message || `Failed to ${isEditMode ? 'update' : 'create'} gig. Please try again.`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const addTag = (tag: string) => {
    if (tag && !formData.tags.includes(tag)) {
      setFormData(prev => ({ ...prev, tags: [...prev.tags, tag] }));
    }
  };
  const removeTag = (tag: string) => {
    setFormData(prev => ({ ...prev, tags: prev.tags.filter((t: string) => t !== tag) }));
  };

  return (
    <>
      {/* Scrim */}
      <div
        className="fixed inset-0 z-40 bg-ink-900/40 backdrop-blur-[2px]"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Slide-out drawer from the right */}
      <div
        className="fixed inset-y-0 right-0 z-50 flex w-full max-w-lg flex-col border-l border-ink-200 bg-[var(--color-surface)] shadow-2xl dark:border-dark-border"
        role="dialog"
        aria-modal="true"
        aria-label={isEditMode ? "Edit Gig" : "Create New Gig"}
        style={{ animation: "slideInRight 0.25s ease-out" }}
      >
        {/* Sticky header */}
        <div className="flex shrink-0 items-center justify-between border-b border-ink-200 px-6 py-4 dark:border-dark-border">
          <div>
            <h2 className="text-[1.0625rem] font-semibold text-ink-900 dark:text-ink-50">
              {isEditMode ? "Edit gig" : "Create gig"}
            </h2>
            <p className="mt-0.5 text-[0.75rem] text-ink-500 dark:text-ink-400">
              Present the service clearly — what you deliver and when.
            </p>
          </div>
          <button
            onClick={onClose}
            className="btn-icon btn-icon-sm"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable body — keyboard-safe on mobile */}
        <div className="flex-1 overflow-y-auto">
          <form id="create-gig-form" onSubmit={handleSubmit} className="p-6 space-y-6">

            {/* Cover Image Upload */}
            <div>
              <label className="field-label">
                Cover Image
              </label>
              <input
                type="file"
                ref={gigImageInputRef}
                className="hidden"
                accept="image/*"
                onChange={handleGigImageChange}
              />
              {imagePreview ? (
                <div className="group relative overflow-hidden rounded-md border border-ink-200 dark:border-dark-border">
                  <img src={imagePreview} alt="Gig cover preview" className="w-full h-44 object-cover" />
                  <button
                    type="button"
                    onClick={openImagePicker}
                    className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex flex-col items-center justify-center text-white gap-2 text-sm font-semibold"
                  >
                    <Upload className="w-6 h-6" /> Change Image
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={openImagePicker}
                  disabled={isUploadingImage}
                  className="flex h-36 w-full flex-col items-center justify-center gap-2 rounded-md border border-dashed border-ink-300 text-ink-400 transition-colors hover:border-ink-400 hover:text-ink-700 disabled:opacity-50 dark:border-dark-border dark:text-ink-400 dark:hover:border-line-strong dark:hover:text-ink-200"
                >
                  {isUploadingImage ? (
                    <><Loader2 className="w-7 h-7 animate-spin" /><span className="text-sm">Uploading…</span></>
                  ) : (
                    <><ImageIcon className="w-7 h-7" /><span className="text-sm font-medium">Click to upload cover image</span><span className="text-xs">PNG, JPG up to 8 MB</span></>
                  )}
                </button>
              )}
            </div>

            {/* Title */}
            <div>
              <label className="field-label">
                Gig Title *
              </label>
              <input
                type="text"
                required
                value={formData.title}
                onChange={(e) => setFormData(prev => ({ ...prev, title: e.target.value }))}
                placeholder="I will create a responsive website for your business"
                className="input-field"
              />
            </div>

            {/* Category — create only */}
            {!isEditMode && (
              <div>
                <label className="field-label">
                  Category *
                </label>
                <select
                  required
                  value={formData.category}
                  onChange={(e) => setFormData(prev => ({ ...prev, category: e.target.value }))}
                  className="input-field"
                >
                  <option value="">Select a category</option>
                  {categories.map((category) => (
                    <option key={category._id} value={category.name}>{category.name}</option>
                  ))}
                </select>
              </div>
            )}

            {/* Description */}
            <div>
              <label className="field-label">
                Description *
              </label>
              <textarea
                required
                value={formData.description}
                onChange={(e) => setFormData(prev => ({ ...prev, description: e.target.value }))}
                rows={4}
                placeholder="Describe what you'll deliver, your process, and what makes your service unique..."
                className="input-field resize-y min-h-[120px]"
              />
            </div>

            {/* Price + Delivery */}
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="field-label">
                  Starting Price *
                </label>
                <div className="relative">
                  <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-500 dark:text-ink-400">₹</span>
                  <input
                    type="number"
                    required
                    min="5"
                    value={formData.basePrice}
                    onChange={(e) => setFormData(prev => ({ ...prev, basePrice: parseInt(e.target.value) }))}
                    className="input-field !pl-8"
                  />
                </div>
              </div>
              <div>
                <label className="field-label">
                  Delivery (days) *
                </label>
                <input
                  type="number"
                  required
                  min="1"
                  max="30"
                  value={formData.deliveryTime}
                  onChange={(e) => setFormData(prev => ({ ...prev, deliveryTime: parseInt(e.target.value) }))}
                  className="input-field"
                />
              </div>
            </div>

            {/* Tags */}
            <div>
              <label className="field-label">
                Tags
              </label>
              <div className="flex flex-wrap gap-2 mb-2">
                {formData.tags.map((tag: string) => (
                  <span key={tag} className="badge-primary flex items-center gap-1">
                    {tag}
                    <button
                      type="button"
                      onClick={() => removeTag(tag)}
                      className="hover:text-primary-900 dark:hover:text-primary-200 ml-0.5"
                      aria-label={`Remove tag ${tag}`}
                    >×</button>
                  </span>
                ))}
              </div>
              <input
                type="text"
                placeholder="Type a tag and press Enter"
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addTag(e.currentTarget.value.trim());
                    e.currentTarget.value = "";
                  }
                }}
                className="input-field"
              />
            </div>
          </form>
        </div>

        {/* Sticky footer — always visible, above keyboard */}
        <div className="flex shrink-0 gap-2 border-t border-ink-200 bg-ink-50/60 px-6 py-4 dark:border-dark-border dark:bg-dark-surface-2/40">
          <button type="button" onClick={onClose} className="btn-secondary flex-1">
            Cancel
          </button>
          <button
            type="submit"
            form="create-gig-form"
            disabled={isSubmitting || isUploadingImage}
            className="btn-primary flex-1"
          >
            {isSubmitting
              ? <><Loader2 className="w-4 h-4 animate-spin" /> Saving…</>
              : isEditMode ? "Save Changes" : "Create Gig"}
          </button>
        </div>
      </div>

      <style>{`
        @keyframes slideInRight {
          from { transform: translateX(100%); }
          to   { transform: translateX(0); }
        }
      `}</style>
    </>
  );
}


function OrderCard({ order, onViewDetails, onGenerateTicket, onLeaveReview, onSubmitWork }: any) {
  const isLate = order.deadline && Date.now() > order.deadline && (order.status === 'active' || order.status === 'revision_requested');
  
  const getStatusChip = (status: string) => {
    if (isLate) return <span className="badge-danger"><AlertTriangle className="h-3 w-3" /> Late delivery</span>;
    switch (status) {
      case 'active':
      case 'in_progress':
        return <span className="badge-warning"><Clock className="h-3 w-3" /> Active</span>;
      case 'submitted':
        return <span className="badge-neutral"><Eye className="h-3 w-3" /> In review</span>;
      case 'revision_requested':
        return <span className="badge-warning"><Clock className="h-3 w-3" /> Revision requested</span>;
      case 'completed':
        return <span className="badge-success"><CheckCircle2 className="h-3 w-3" /> Completed</span>;
      default:
        return <span className="badge-neutral capitalize">{status.replace('_', ' ')}</span>;
    }
  };

  return (
    <div className="card p-5 sm:p-6">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="mb-1 break-words text-[1.0625rem] font-semibold text-ink-900 dark:text-ink-50">{order.title}</h3>
          {order.client && (
            <p className="text-[0.8125rem] text-ink-500 dark:text-ink-400">Client: {order.client.firstName} {order.client.lastName}</p>
          )}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-2 text-right">
          {getStatusChip(order.status)}
          <p className="text-[0.8125rem] font-semibold text-[var(--success-fg)]">Payout ₹{order.freelancerPayout || Math.round(order.price * 0.9)}</p>
        </div>
      </div>

      {order.deadline && (order.status === 'active' || order.status === 'revision_requested') && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-md border border-ink-200 bg-ink-50 px-3 py-2.5 text-[0.8125rem] dark:border-dark-border dark:bg-dark-surface-2">
          <span className="text-ink-600 dark:text-ink-300">Deadline {new Date(order.deadline).toLocaleString()}</span>
          <span className={`font-medium ${isLate ? 'text-[var(--danger-fg)]' : 'text-ink-900 dark:text-ink-100'}`}>
            {isLate ? "Overdue" : `${Math.max(0, Math.floor((order.deadline - Date.now()) / (1000 * 60 * 60)))} hours left`}
          </span>
        </div>
      )}

      {order.status === 'revision_requested' && order.revisionNotes && (
        <div className="alert-warning mb-4 text-[0.8125rem]">
          <p><strong className="font-semibold">Client requested a revision.</strong> {order.revisionNotes}</p>
        </div>
      )}

      <div className="pt-1">
        <OrderActionButtons order={order} role="freelancer" />
      </div>

      <div className="mt-4 flex flex-wrap justify-end gap-2 border-t border-ink-200 pt-4 dark:border-dark-border">
        <button onClick={onViewDetails} className="btn-secondary btn-sm">
          View details
        </button>
        
        {(order.status === 'active' || order.status === 'revision_requested') && (
          <button onClick={onSubmitWork} className="btn-primary btn-sm">
            Submit work
          </button>
        )}

        {order.status !== 'completed' && order.status !== 'cancelled' && order.status !== 'disputed' && (
          <button onClick={onGenerateTicket} className="btn-danger-quiet btn-sm">
            Generate ticket
          </button>
        )}
        {order.status === 'completed' && !order.hasReviewed && order.orderId && (
          <button onClick={onLeaveReview} className="btn-primary btn-sm">
            Leave review
          </button>
        )}
      </div>
    </div>
  );
}

function SubmitWorkModal({ order, onClose }: { order: any, onClose: () => void }) {
  const [message, setMessage] = useState("");
  const [link, setLink] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submitDelivery = useMutation((api as any).projects.submitDelivery);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    try {
      await submitDelivery({ orderId: order._id, message, link });
      toast.success("Work submitted successfully! Client has 3 days to review.");
      onClose();
    } catch (err: any) {
      toast.error(err.message || "Failed to submit work.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-content max-w-md" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Submit work">
        <div className="modal-header items-center">
          <h2 className="text-[1.0625rem] font-semibold text-ink-900 dark:text-ink-50">Submit work</h2>
          <button onClick={onClose} className="btn-icon btn-icon-sm -mr-1.5" aria-label="Close">
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>
        <form onSubmit={handleSubmit}>
          <div className="modal-body space-y-4">
            <div>
              <label className="field-label" htmlFor="delivery-message">Delivery message</label>
              <textarea id="delivery-message" required value={message} onChange={e => setMessage(e.target.value)} className="input-field h-auto py-2" rows={4} placeholder="Describe what you have delivered…" />
            </div>
            <div>
              <label className="field-label" htmlFor="delivery-link">Link to work <span className="font-normal text-ink-500 dark:text-ink-400">(optional)</span></label>
              <input id="delivery-link" type="url" value={link} onChange={e => setLink(e.target.value)} className="input-field" placeholder="https://github.com/…" />
            </div>
          </div>
          <div className="modal-footer">
            <button type="button" onClick={onClose} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={isSubmitting || !message.trim()} className="btn-primary">
              {isSubmitting ? "Submitting…" : "Submit delivery"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
