import { useState, useRef, Suspense, lazy } from "react";
import { useQuery, useMutation, usePaginatedQuery, useAction } from "convex/react";
import { api } from "../../convex/_generated/api";
import { toast } from "sonner";
import { Id } from "../../convex/_generated/dataModel";
import { ProposalActions } from "./ProposalActions";
import { GigBrowser } from "./GigBrowser";
import { compressImage } from "@/lib/imageUtils";
import { analyticsEvents, trackWhenSucceeded } from "../lib/analyticsEvents";
import { track } from "../lib/analytics";
import { PayButton } from "./PayButton";
import { OrderActionButtons } from "./OrderActionButtons";
import {
  RAZORPAY_CHECKOUT_NAME,
  RAZORPAY_THEME_COLOR,
  useRazorpayScript,
} from "../hooks/useRazorpayScript";
import { DisputeNotice } from "./DisputeNotice";
import { Helmet } from "react-helmet-async";
import { getProfilePictureUrl, getStorageUrl } from "@/lib/storageHelpers";
import LoadingState from "./LoadingState";
import ConfirmModal from "./ConfirmModal";
import { PaymentMethodBadges } from "./PaymentMethodBadges";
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
  CreditCard, 
  ArrowLeft, 
  GraduationCap, 
  ChevronLeft, 
  ChevronRight,
  ImageIcon,
  ExternalLink,
  XCircle
} from "lucide-react";

const ChatInterface = lazy(() => import("./Chat").then(m => ({ default: m.ChatInterface })));

// Main component for the client dashboard
export function ClientDashboard({ profile, activeTab, onOpenChat, onOpenSupport }: { profile: any, activeTab: string, onOpenChat?: (data?: any) => void, onOpenSupport?: (orderId?: string, projectId?: string) => void }) {
  const myProjects = useQuery(api.projects.getMyProjects, {});
  const notifications = useQuery(api.proposals.getNotifications, {}) || [];
  const { results: myOrdersResults, status: ordersStatus, loadMore: loadMoreOrders } = 
    usePaginatedQuery(api.projects.getMyClientOrders, {}, { initialNumItems: 20 });
  const myOrders = myOrdersResults;
  const [selectedProject, setSelectedProject] = useState<Id<"projectRequests"> | null>(null);
  const [viewingFreelancer, setViewingFreelancer] = useState<Id<"users"> | null>(null);
  const [showNotifications, setShowNotifications] = useState(false);
  const markAsRead = useMutation(api.proposals.markAsRead);
  const markAllAsRead = useMutation(api.proposals.markAllAsRead);
  const completeOrder = useMutation(api.projects.completeOrderAndReleaseFunds);
  
  const [releaseModal, setReleaseModal] = useState<{
    orderId: Id<"orders">
  } | null>(null);
  const [isReleasing, setIsReleasing] = useState(false);
  
  // Chat state
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [chatInitData, setChatInitData] = useState<any>(null);
  const { results: conversations } = usePaginatedQuery(api.chat.getConversations, {}, { initialNumItems: 20 });
  const totalUnread = (conversations || []).reduce((acc, c) => acc + c.unreadCount, 0);

  // Profile Picture Upload
  const generateUploadUrl = useMutation((api as any).profiles.generateUploadUrl);
  const updateProfile = useMutation((api as any).profiles.updateProfile);
  const validateUpload = useMutation(api.storage.validateUpload);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [showProfilePhotoModal, setShowProfilePhotoModal] = useState(false);

  const handleSelectProject = (projectId: Id<"projectRequests">) => {
    setSelectedProject(projectId);
    track("viewed_proposals", { projectId });
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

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

  const handleReleaseFunds = (orderId: Id<"orders">) => {
    setReleaseModal({ orderId });
  };

  const handleReleaseConfirm = async () => {
    if (!releaseModal) return;
    setIsReleasing(true);
    try {
      await trackWhenSucceeded(
        completeOrder({ orderId: releaseModal.orderId }),
        analyticsEvents.fundsReleased("release_modal")
      );
      toast.success("Work approved and funds released to the freelancer!");
    } catch (error: any) {
      toast.error(error.message || "Failed to release funds. Please try again.");
    } finally {
      setIsReleasing(false);
      setReleaseModal(null);
    }
  };

  const unreadCount = notifications.filter(n => !n.isRead).length;

  if (viewingFreelancer) {
    return <FreelancerProfile userId={viewingFreelancer} onBack={() => setViewingFreelancer(null)} />;
  }

  if (selectedProject && !viewingFreelancer) {
    return (
      <>
        <ProjectProposals
          projectId={selectedProject}
          onBack={() => setSelectedProject(null)}
          onViewProfile={setViewingFreelancer}
          clientProfile={profile}
          onChat={(freelancerId) => {
            if (onOpenChat) {
              onOpenChat({ projectId: selectedProject, clientId: profile.userId, freelancerId });
            } else {
              setChatInitData({ projectId: selectedProject, clientId: profile.userId, freelancerId });
              setIsChatOpen(true);
            }
          }}
        />
        <Suspense fallback={null}>
          <ChatInterface isOpen={isChatOpen} onClose={() => setIsChatOpen(false)} initialConversation={chatInitData} currentUserId={profile.userId} />
        </Suspense>
      </>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="page-title">
            {activeTab === "projects" && "My projects"}
            {activeTab === "orders" && "My orders"}
            {activeTab === "post-project" && "Post a project"}
            {activeTab === "browse-services" && "Browse services"}
            {activeTab !== "projects" && activeTab !== "post-project" && activeTab !== "orders" && activeTab !== "browse-services" && "Dashboard"}
          </h1>
          <p className="page-subtitle">
            {activeTab === "projects" && "Manage your posted project requests"}
            {activeTab === "orders" && "Track your ongoing and completed projects"}
            {activeTab === "post-project" && "Describe your project and receive proposals from talented students"}
            {activeTab === "browse-services" && "Find talented freelancers for your projects"}
            {activeTab !== "projects" && activeTab !== "post-project" && activeTab !== "orders" && activeTab !== "browse-services" &&
              "Welcome back, " + profile.firstName}
          </p>
        </div>
        <div className="relative flex gap-4">
          
          <div className="relative">
            
            {showNotifications && (
              <div className="menu-panel w-80">
                <div className="menu-header flex items-center justify-between">
                  <h3 className="text-[0.8125rem] font-semibold text-ink-900 dark:text-ink-50">Notifications</h3>
                  <button onClick={() => setShowNotifications(false)} className="btn-icon btn-icon-sm -mr-1.5" aria-label="Close notifications">✕</button>
                </div>
                <div className="max-h-96 overflow-y-auto">
                  {notifications.length === 0 ? (
                    <div className="px-4 py-8 text-center text-[0.8125rem] text-ink-500 dark:text-ink-400">No notifications</div>
                  ) : (
                    notifications.map((n: any) => (
                      <div key={n._id} className={`cursor-pointer border-b border-ink-200/70 px-4 py-3 transition-colors last:border-b-0 hover:bg-ink-50 dark:border-dark-border dark:hover:bg-dark-surface-2 ${!n.isRead ? 'bg-ink-50 dark:bg-dark-surface-2' : ''}`} onClick={() => { if (!n.isRead) markAsRead({ notificationId: n._id }); }}>
                        <p className="text-[0.8125rem] leading-snug text-ink-700 dark:text-ink-200">{n.message}</p>
                        <span className="mt-1 block font-mono text-[10px] uppercase tracking-[0.1em] text-ink-500 dark:text-ink-400">{new Date(n._creationTime).toLocaleDateString()}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
      
      {activeTab === 'projects' && (
        myProjects === undefined ? (
          <LoadingState message="Loading your projects..." />
        ) : (
          <ProjectList projects={myProjects} onSelectProject={handleSelectProject} onReleaseFunds={handleReleaseFunds} />
        )
      )}

      {activeTab === 'orders' && (
        ordersStatus === "LoadingFirstPage" ? (
          <LoadingState message="Loading your orders..." />
        ) : (
          <>
            <OrderList orders={myOrders || []} onOpenSupport={onOpenSupport} />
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

      {activeTab === 'post-project' && (
        <PostProjectForm />
      )}

      {activeTab === 'browse-services' && (
        <GigBrowser userType="client" onViewProfile={setViewingFreelancer} hideHeader={true} />
      )}
      
      <Suspense fallback={null}>
        <ChatInterface 
          isOpen={isChatOpen} 
          onClose={() => setIsChatOpen(false)} 
          initialConversation={chatInitData}
          currentUserId={profile.userId}
        />
      </Suspense>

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
              <div className="mb-1 flex justify-center">
                <img 
                  src={getProfilePictureUrl(profile.profilePictureUrl, profile.profilePicture)} 
                  alt="Profile"
                  className="h-44 w-44 rounded-full border border-ink-200 object-cover dark:border-dark-border"
                  onError={(e) => { e.currentTarget.src = '/default-avatar.png'; }}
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

      <ConfirmModal
        isOpen={releaseModal !== null}
        title="Release Funds to Freelancer"
        message="Are you sure you want to approve this work and release funds to the freelancer? This action cannot be undone."
        confirmLabel="Yes, Release Funds"
        confirmVariant="success"
        isLoading={isReleasing}
        onConfirm={handleReleaseConfirm}
        onCancel={() => setReleaseModal(null)}
      />
      
    </div>
  );
}

function OrderFreelancerAvatar({ freelancer }: { freelancer: any }) {
  return (
    <div className="flex items-center gap-2 text-[0.8125rem] text-ink-500 dark:text-ink-400">
      <img 
        src={getProfilePictureUrl(freelancer.profilePictureUrl, freelancer.profilePicture)} 
        alt="Freelancer" 
        className="h-6 w-6 rounded-full border border-ink-200 object-cover dark:border-dark-border" 
        onError={(e) => { e.currentTarget.src = '/default-avatar.png'; }}
      />
      <span>{freelancer.firstName} {freelancer.lastName}</span>
    </div>
  );
}



// Component to display the list of orders
function OrderList({ orders, onOpenSupport }: { orders: any[], onOpenSupport?: (orderId?: string, projectId?: string) => void }) {
  const [reviewOrderId, setReviewOrderId] = useState<Id<"orders"> | null>(null);
  const [viewOrder, setViewOrder] = useState<any | null>(null);

  const handleDispute = (orderId: string, projectId?: string) => {
    if (onOpenSupport) {
      onOpenSupport(orderId, projectId);
    }
  };


  if (orders.length === 0) {
    return (
      <div className="empty-state">
        <div className="empty-state-icon">
          <Package className="h-5 w-5" strokeWidth={1.75} />
        </div>
        <h3 className="text-[0.9375rem] font-semibold text-ink-900 dark:text-ink-50">No orders yet</h3>
        <p className="section-note mt-1">When you accept a proposal, your project will appear here.</p>
      </div>
    );
  }

  const getStatusChip = (status: string) => {
    switch (status) {
      case 'in_progress':
      case 'active':
        return (
          <span className="badge-warning w-fit">
            <Clock className="h-3 w-3" /> In progress
          </span>
        );
      case 'completed':
        return (
          <span className="badge-success w-fit">
            <CheckCircle2 className="h-3 w-3" /> Completed
          </span>
        );
      case 'delivered':
        return (
          <span className="badge-warning w-fit">
            <Eye className="h-3 w-3" /> Awaiting approval
          </span>
        );
      case 'cancelled':
        return (
          <span className="badge-danger w-fit">
            <XCircle className="h-3 w-3" /> Cancelled
          </span>
        );
      case 'disputed':
        return (
          <span className="badge-danger w-fit">
            <AlertTriangle className="h-3 w-3" /> Disputed
          </span>
        );
      default:
        return (
          <span className="badge-neutral w-fit capitalize">
            {status.replace('_', ' ')}
          </span>
        );
    }
  };

  return (
    <div className="space-y-4">
      {orders.map((order) => (
        <div key={order._id} className="card p-5 sm:p-6">
          <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="mb-1 break-words text-[1.0625rem] font-semibold text-ink-900 dark:text-ink-50">{order.title}</h3>
              {order.freelancer && (
                <OrderFreelancerAvatar freelancer={order.freelancer} />
              )}
            </div>
            <div className="flex shrink-0 flex-col items-end gap-2 text-right">
              {getStatusChip(order.status)}
              <p className="text-[0.8125rem] font-medium text-ink-500 dark:text-ink-400">Price ₹{order.price}</p>
            </div>
          </div>
          <DisputeNotice dispute={order.dispute} />
          <div className="pt-1">
            <OrderActionButtons order={order} role="client" />
          </div>
          <div className="mt-4 flex flex-wrap justify-end gap-2 border-t border-ink-200 pt-4 dark:border-dark-border">
            {order.status === 'pending_payment' && (
              <div className="mr-auto">
                <PayButton orderId={order._id} amount={order.price} />
              </div>
            )}
            <button 
              onClick={() => setViewOrder(order)}
              className="btn-secondary btn-sm"
            >
              View details
            </button>
            {order.status !== 'completed' && order.status !== 'cancelled' && order.status !== 'disputed' && order.status !== 'open' && order.status !== 'pending_payment' && (
              <button 
                onClick={() => handleDispute(order._id, order.projectId)}
                className="btn-ghost btn-sm"
              >
                Contact support
              </button>
            )}
            {order.status === 'completed' && !order.hasReviewed && order.orderId && (
              <button 
                onClick={() => setReviewOrderId(order.orderId as Id<"orders">)}
                className="btn-primary btn-sm"
              >
                Leave review
              </button>
            )}
            {order.status === 'completed' && order.hasReviewed && (
              <span className="flex items-center gap-1.5 rounded bg-[var(--success-bg)] px-3 py-1.5 text-[0.8125rem] font-medium text-[var(--success-fg)]">
                <CheckCircle2 className="w-4 h-4 text-green-600" />
                Review Submitted
              </span>
            )}
          </div>
        </div>
      ))}
      {reviewOrderId && (
        <ReviewModal orderId={reviewOrderId} onClose={() => setReviewOrderId(null)} />
      )}
      {viewOrder && (
        <div className="modal-overlay" onClick={() => setViewOrder(null)}>
          <div role="dialog" aria-modal="true" aria-label="Order details" onClick={(e) => e.stopPropagation()} className="modal-content max-w-lg">
            <div className="modal-header items-center">
              <h2 className="font-display text-[1.6rem] leading-tight text-ink-900 dark:text-ink-50">Order details</h2>
              <button onClick={() => setViewOrder(null)} aria-label="Close order details" className="btn-icon btn-icon-sm -mr-1.5">
                <X className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </div>
            <div className="modal-body space-y-4">
              <div>
                <h3 className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-500 dark:text-ink-400">Title</h3>
                <p className="text-gray-900 dark:text-white font-semibold">{viewOrder.title}</p>
              </div>
              <div>
                <h3 className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-500 dark:text-ink-400">Description</h3>
                <p className="text-gray-700 dark:text-gray-300 whitespace-pre-wrap">{viewOrder.description}</p>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <h3 className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-500 dark:text-ink-400">Price</h3>
                  <p className="text-gray-900 dark:text-white font-semibold">₹{viewOrder.price}</p>
                </div>
                <div>
                  <h3 className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-500 dark:text-ink-400">Delivery Time</h3>
                  <p className="text-gray-900 dark:text-white font-semibold">{viewOrder.deliveryTime} days</p>
                </div>
                <div>
                  <h3 className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-500 dark:text-ink-400">Status</h3>
                  <div className="mt-1">{getStatusChip(viewOrder.status)}</div>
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

function ReviewModal({ orderId, onClose }: { orderId: Id<"orders">, onClose: () => void }) {
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submitReview = useMutation(api.reviews.submitReview);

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
            <div>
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

// Component to display the list of projects
function ProjectList({ projects, onSelectProject, onReleaseFunds }: { projects: any[], onSelectProject: (id: Id<"projectRequests">) => void, onReleaseFunds: (orderId: Id<"orders">) => void }) {
  if (projects.length === 0) {
    return (
      <div className="empty-state">
        <div className="empty-state-icon">
          <ClipboardList className="h-5 w-5" strokeWidth={1.75} />
        </div>
        <h3 className="text-[0.9375rem] font-semibold text-ink-900 dark:text-ink-50">No projects yet</h3>
        <p className="section-note mt-1">Post your first project to start receiving proposals.</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {projects.map((project) => (
        <div key={project._id} className="card p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <h3 className="mb-1 break-words text-[1.0625rem] font-semibold text-ink-900 dark:text-ink-50">{project.title}</h3>
              <p className="mb-3 text-[0.8125rem] leading-relaxed text-ink-500 dark:text-ink-400">{project.description}</p>
              <div className="mb-1 flex flex-wrap gap-1.5">
                {project.skills.map((skill: string) => (
                  <span key={skill} className="chip">
                    {skill}
                  </span>
                ))}
              </div>
            </div>
            <div className="flex flex-col items-end gap-2">
              <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-500 dark:text-ink-400">{project.proposalCount} proposals</p>
              {project.status === 'in_progress' && project.orderId && project.orderStatus !== 'completed' ? (
                <button
                  onClick={() => onReleaseFunds(project.orderId)}
                  className="btn-primary btn-sm whitespace-nowrap"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" /> Release funds
                </button>
              ) : project.status === 'completed' ? (
                <span className="badge-success whitespace-nowrap">
                  <CheckCircle2 className="h-3 w-3" /> Completed
                </span>
              ) : (
                <button
                  onClick={() => onSelectProject(project._id)}
                  disabled={project.status !== 'open'}
                  className="btn-primary btn-sm whitespace-nowrap"
                >
                  {project.status === 'open' ? 'View proposals' : `Project ${project.status.replace('_', ' ')}`}
                </button>
              )}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

function ProjectProposals({
  projectId,
  onBack,
  onViewProfile,
  clientProfile,
  onChat
}: {
  projectId: Id<"projectRequests">;
  onBack: () => void;
  onViewProfile: (userId: Id<"users">) => void;
  clientProfile: any;
  onChat: (userId: Id<"users">) => void;
}) {
  const proposals = useQuery(api.projectRequests.getProposalsForProject, { projectId }) || [];
  const project = useQuery(api.projects.getProjectById, { projectId });
  const recommendations = useQuery(api.recommendations.getRecommendedFreelancers, { projectId }) || [];


  return (
    <div className="space-y-6">
      <div>
        <button onClick={onBack} className="btn-ghost btn-sm -ml-3 mb-3">
          <ArrowLeft className="h-4 w-4" strokeWidth={1.75} />
          Back to projects
        </button>
        <h1 className="page-title">Proposals for {project?.title}</h1>
        <p className="page-subtitle">Review proposals from freelancers for your project.</p>
      </div>
      {proposals.length === 0 ? (
        <div className="empty-state">
          <div className="empty-state-icon">
            <Inbox className="h-5 w-5" strokeWidth={1.75} />
          </div>
          <h3 className="text-[0.9375rem] font-semibold text-ink-900 dark:text-ink-50">No proposals yet</h3>
          <p className="section-note mt-1">You will be notified when freelancers submit proposals for this project.</p>
        </div>
      ) : (
        <div className="space-y-4">
          {proposals.map((p) => (
            <div key={p._id} className="card p-5 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[1.0625rem] font-semibold text-ink-900 dark:text-ink-50">{p.freelancerName}</p>
                  <p className="mt-0.5 text-[0.8125rem] text-ink-500 dark:text-ink-400">
                    Proposed price <span className="font-medium text-ink-900 dark:text-ink-100">₹{p.proposedPrice}</span>
                  </p>
                </div>
                <span className={`shrink-0 ${p.status === 'accepted' ? 'badge-success' : p.status === 'payment_pending' ? 'badge-warning' : 'badge-neutral'}`}>
                  {p.status === 'payment_pending' ? 'Payment pending' : p.status}
                </span>
              </div>
              <div className="mt-4 border-t border-ink-200 pt-4 dark:border-dark-border">
                <p className="text-[0.875rem] leading-relaxed text-ink-600 dark:text-ink-300">{p.coverLetter}</p>
              </div>
              <div className="mt-4 border-t border-ink-200 pt-4 dark:border-dark-border">
                {project?.status === 'open' && p.status !== 'accepted' && p.status !== 'rejected' && (
                  <div className="mb-4">
                    <ProposalActions 
                      proposalId={p._id}
                      amount={p.proposedPrice}
                      clientName={`${clientProfile.firstName} ${clientProfile.lastName}`}
                      disabledReason={
                        p.freelancerIsPayoutReady
                          ? undefined
                          : "This freelancer is still completing Razorpay payout verification."
                      }
                    />
                  </div>
                )}
                <div className="flex items-center space-x-3">
                  <button onClick={() => onChat(p.freelancerId)} className="btn-secondary btn-sm">
                    <MessageSquare className="h-4 w-4" strokeWidth={1.75} /> Chat
                  </button>
                  <button onClick={() => onViewProfile(p.freelancerId)} className="btn-ghost btn-sm">
                    View profile
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* AI Recommendations Section */}
      {project?.status === 'open' && (
        <div className="mt-10 border-t border-ink-200 pt-7 dark:border-dark-border">
          <div className="mb-5">
            <h2 className="section-title">Recommended freelancers</h2>
            <p className="section-note mt-1">Top matches based on skills, rating and college.</p>
          </div>
          
          <div className="grid gap-4 md:grid-cols-2">
            {recommendations.map((freelancer) => (
              <div key={freelancer._id} className="card p-5">
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-3">
                    <img 
                      src={getProfilePictureUrl(undefined, freelancer.profilePicture)} 
                      className="w-12 h-12 rounded-full object-cover" 
                      onError={(e) => { e.currentTarget.src = '/default-avatar.png'; }}
                    />
                    <div>
                      <h3 className="text-[0.9375rem] font-semibold text-ink-900 dark:text-ink-50">{freelancer.firstName} {freelancer.lastName}</h3>
                      <p className="text-[0.75rem] font-medium text-accent dark:text-[var(--color-accent)]">{Math.round(freelancer.score)}% match</p>
                    </div>
                  </div>
                  <button onClick={() => onViewProfile(freelancer.userId)} className="btn-ghost btn-sm -mr-2">View profile</button>
                </div>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {freelancer.skills?.slice(0, 3).map((s: string) => (
                    <span key={s} className="chip">{s}</span>
                  ))}
                </div>
                <button onClick={() => onChat(freelancer.userId)} className="btn-secondary btn-sm mt-4 w-full">
                  Message freelancer
                </button>
              </div>
            ))}
            {recommendations.length === 0 && (
              <p className="section-note col-span-2">No specific recommendations found for this project yet.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// Component to display a freelancer's public profile
function FreelancerProfile({ userId, onBack }: { userId: Id<"users">, onBack: () => void }) {
  const profileData = useQuery(api.projects.getFreelancerPublicProfile, { userId });
  const [hireGig, setHireGig] = useState<any | null>(null);

  const [currentMonth, setCurrentMonth] = useState(new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const handlePrevMonth = () => {
    setCurrentMonth(prev => new Date(prev.getFullYear(), prev.getMonth() - 1, 1));
  };
  const handleNextMonth = () => {
    setCurrentMonth(prev => new Date(prev.getFullYear(), prev.getMonth() + 1, 1));
  };

  if (!profileData) {
    return <div>Loading profile...</div>;
  }

  const { profile, completedProjects, reviews, activityMap = {}, gigs = [] } = profileData as any;
  if (!profile) {
    return <div>Freelancer profile not found.</div>;
  }

  // Calculate completeness
  let completeness = 0;
  if (profile.firstName) completeness += 20;
  if (profile.bio) completeness += 20;
  if (profile.skills && profile.skills.length > 0) completeness += 20;
  if (profile.collegeName) completeness += 20;
  if (profile.profilePicture) completeness += 20;

  // Determine Level
  let level = "Novice";
  if (completedProjects.length >= 10) level = "Top Talent";
  else if (completedProjects.length >= 3) level = "Rising Star";

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      <Helmet>
        <title>{profile.firstName} {profile.lastName} - {profile.tagline || "Student Freelancer"} | CollegeGig</title>
        <meta name="description" content={`Hire ${profile.firstName} ${profile.lastName}, a verified student freelancer from ${profile.collegeName || 'India'}. ${profile.bio?.substring(0, 150) || 'Check out my portfolio and hire me for your next project.'}`} />
        <meta name="keywords" content={`hire ${profile.firstName}, college students freelancing India, student web developer India`} />
      </Helmet>
      <div>
        <button onClick={onBack} className="btn-ghost btn-sm -ml-3">
          <ArrowLeft className="h-4 w-4" strokeWidth={1.75} />
          Back
        </button>
      </div>
      
      <div className="card p-6 sm:p-8">
        <div className="flex flex-col md:flex-row gap-8">
          {/* Left Column: Basic Info & Avatar */}
          <div className="md:w-1/3 flex flex-col items-center text-center">
            {/* Profile picture with verified ring */}
            <div className="relative mb-4">
              <img 
                src={getProfilePictureUrl(undefined, profile.profilePicture)} 
                alt={`${profile.firstName} ${profile.lastName}`}
                className="h-32 w-32 rounded-lg border border-ink-200 object-cover dark:border-dark-border" 
                onError={(e) => { e.currentTarget.src = '/default-avatar.png'; }}
              />
              {profile.isVerified && (
                <div
                  className="absolute -bottom-2 -right-2 flex h-7 w-7 items-center justify-center rounded-full border-2 border-[#F7F5EF] bg-ink-900 text-[#F7F5EF] dark:border-dark-bg dark:bg-ink-50 dark:text-ink-900"
                  title="Verified Student"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7"/>
                  </svg>
                </div>
              )}
            </div>

            <h1 className="mb-0.5 font-display text-[1.75rem] leading-tight text-ink-900 dark:text-ink-50">
              {profile.firstName} {profile.lastName}
            </h1>
            <p className="mb-3 text-[0.875rem] text-ink-500 dark:text-ink-400">
              {profile.tagline || "Student Freelancer"}
            </p>
            
            {/* Rating stars inline */}
            {profile.averageRating && (
              <div className="flex items-center gap-1 mb-3">
                {Array.from({ length: 5 }).map((_, i) => (
                  <svg key={i} className={`w-4 h-4 ${i < Math.round(profile.averageRating) ? 'text-yellow-400' : 'text-gray-200'} fill-current`} viewBox="0 0 20 20">
                    <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z"/>
                  </svg>
                ))}
                <span className="text-sm font-semibold text-gray-700 dark:text-gray-300 ml-1">
                  {profile.averageRating.toFixed(1)}
                </span>
                <span className="text-xs text-ink-500 dark:text-ink-400">
                  ({profile.totalReviews} reviews)
                </span>
              </div>
            )}
            
            {/* College info */}
            {profile.collegeName && (
              <div className="flex items-center gap-1.5 text-sm text-gray-600 dark:text-ink-400 mb-1">
                <svg className="w-4 h-4 text-ink-500 dark:text-ink-400 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 14l9-5-9-5-9 5 9 5zm0 0l6.16-3.422a12.083 12.083 0 01.665 6.479A11.952 11.952 0 0012 20.055a11.952 11.952 0 00-6.824-2.998 12.078 12.078 0 01.665-6.479L12 14z"/>
                </svg>
                <span className="truncate">{profile.collegeName}</span>
              </div>
            )}
            {profile.graduationYear && (
              <p className="text-xs text-ink-500 dark:text-ink-400 mb-4">Class of {profile.graduationYear}</p>
            )}

            {/* Tier badge */}
            <div className="mb-3 w-full rounded-md border border-ink-200 bg-ink-50 px-4 py-3 text-center dark:border-dark-border dark:bg-dark-surface-2">
              <p className="mb-0.5 font-mono text-[10px] uppercase tracking-[0.12em] text-ink-500 dark:text-ink-400">
                Freelancer tier
              </p>
              <p className="flex items-center justify-center gap-1.5 text-[0.9375rem] font-semibold text-ink-900 dark:text-ink-100">
                {level === "Top Talent" && <Trophy className="h-4 w-4 text-amber-500" strokeWidth={1.75} />}
                {level === "Rising Star" && <Star className="h-4 w-4 fill-current text-yellow-500" />}
                {level}
              </p>
            </div>
          </div>

          {/* Right Column: Stats & LeetCode Style Progress */}
          <div className="md:w-2/3 space-y-6">
            {/* Gamification & Progress */}
            <div className="rounded-md border border-ink-200 bg-ink-50 p-4 dark:border-dark-border dark:bg-dark-surface-2">
              <div className="mb-2 flex items-center justify-between gap-3">
                <span className="text-[0.8125rem] font-medium text-ink-700 dark:text-ink-200">Profile completeness</span>
                <span className="font-mono text-[11px] text-ink-500 dark:text-ink-400">{completeness}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-ink-200 dark:bg-dark-border">
                <div className="h-1.5 rounded-full bg-ink-900 dark:bg-ink-100" style={{ width: `${completeness}%` }}></div>
              </div>
              {completeness < 100 && (
                <p className="hint mt-2">Add more details like a bio or profile picture to reach 100%.</p>
              )}
            </div>

            {/* Core Metrics */}
            <div className="grid grid-cols-3 gap-3">
              <div className="flex flex-col items-center justify-between rounded-md border border-ink-200 bg-ink-50 p-4 dark:border-dark-border dark:bg-dark-surface-2">
                <p className="mb-1 font-mono text-[10px] uppercase tracking-[0.12em] text-ink-500 dark:text-ink-400">Rating</p>
                <div className="flex items-center justify-center gap-1">
                  <span className="text-[1.125rem] font-semibold text-ink-900 dark:text-ink-50">{profile.averageRating ? profile.averageRating.toFixed(1) : "New"}</span>
                  <Star className="h-3.5 w-3.5 fill-current text-yellow-500" />
                </div>
              </div>
              <div className="flex flex-col items-center justify-between rounded-md border border-ink-200 bg-ink-50 p-4 dark:border-dark-border dark:bg-dark-surface-2">
                <p className="mb-1 font-mono text-[10px] uppercase tracking-[0.12em] text-ink-500 dark:text-ink-400">Completed</p>
                <div className="flex items-center justify-center gap-1">
                  <span className="text-[1.125rem] font-semibold text-ink-900 dark:text-ink-50">{completedProjects.length}</span>
                  <Briefcase className="h-3.5 w-3.5 text-ink-500 dark:text-ink-400" strokeWidth={1.75} />
                </div>
              </div>
              <div className="flex flex-col items-center justify-between rounded-md border border-ink-200 bg-ink-50 p-4 dark:border-dark-border dark:bg-dark-surface-2">
                <p className="mb-1 font-mono text-[10px] uppercase tracking-[0.12em] text-ink-500 dark:text-ink-400">Success</p>
                <div className="flex items-center justify-center gap-1">
                  <span className="text-[1.125rem] font-semibold text-ink-900 dark:text-ink-50">{typeof profileData?.onTimeRate === 'number' ? profileData.onTimeRate + '%' : 'N/A'}</span>
                  <TrendingUp className="h-3.5 w-3.5 text-[var(--success-fg)]" strokeWidth={1.75} />
                </div>
                <p className="mt-1 text-[10px] text-ink-500 dark:text-ink-400">On-time delivery</p>
              </div>
            </div>

            {/* About Me */}
            <div>
              <h3 className="section-title mb-2">About</h3>
              <p className="whitespace-pre-wrap rounded-md border border-ink-200 bg-[var(--color-surface)] p-4 text-[0.875rem] leading-relaxed text-ink-600 dark:border-dark-border dark:text-ink-300">
                {profile.bio || "No bio provided."}
              </p>
            </div>

            {/* Skills */}
            <div>
              <h3 className="section-title mb-2">Skills</h3>
              <div className="flex flex-wrap gap-1.5">
                {profile.skills?.length ? profile.skills.map((skill: string) => (
                  <span key={skill} className="rounded border border-ink-200 bg-[var(--color-surface)] px-2.5 py-1 text-[0.75rem] font-medium text-ink-700 transition-colors hover:border-ink-400 dark:border-dark-border dark:text-ink-200 dark:hover:border-line-strong">
                    {skill}
                  </span>
                )) : <span className="section-note">No skills listed.</span>}
              </div>
            </div>
          </div>
        </div>

        {/* Activity heatmap, built from real completed-order timestamps */}
        <div className="mt-8 border-t border-ink-200 pt-7 dark:border-dark-border">
          <h3 className="section-title mb-3">Activity</h3>
          <div className="rounded-md border border-ink-200 bg-ink-50 p-5 dark:border-dark-border dark:bg-dark-surface-2">
            <div className="mb-5 flex items-center justify-between">
              <button onClick={handlePrevMonth} className="btn-icon btn-icon-sm" aria-label="Previous month">
                <ChevronLeft className="h-4 w-4" strokeWidth={1.75} />
              </button>
              <h4 className="text-[0.875rem] font-medium text-ink-900 dark:text-ink-100">
                {currentMonth.toLocaleString('default', { month: 'long', year: 'numeric' })}
              </h4>
              <button 
                onClick={handleNextMonth} 
                disabled={currentMonth.getMonth() === new Date().getMonth() && currentMonth.getFullYear() === new Date().getFullYear()}
                className="btn-icon btn-icon-sm"
                aria-label="Next month"
              >
                <ChevronRight className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </div>

            <div className="w-full">
              <div className="grid grid-cols-7 gap-2 mb-2">
                {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(day => (
                  <div key={day} className="py-1 text-center font-mono text-[9px] uppercase tracking-[0.1em] text-ink-500 dark:text-ink-400">{day}</div>
                ))}
              </div>
              
              <div className="grid grid-cols-7 gap-2">
                {(() => {
                  const year = currentMonth.getFullYear();
                  const month = currentMonth.getMonth();
                const firstDayOfMonth = new Date(year, month, 1).getDay();
                const daysInMonth = new Date(year, month + 1, 0).getDate();
                
                const days = [];
                for (let i = 0; i < firstDayOfMonth; i++) {
                  days.push(null);
                }
                for (let i = 1; i <= daysInMonth; i++) {
                  days.push(new Date(year, month, i));
                }
                while (days.length % 7 !== 0) {
                  days.push(null);
                }

                return days.map((date, index) => {
                  if (!date) return <div key={`empty-${index}`} className="h-10 sm:h-12"></div>;
                  
                  const dateStr = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
                  const count = activityMap[dateStr] || 0;
                  
                  let intensity = 0;
                  if (count > 0 && count <= 2) intensity = 1;
                  else if (count > 2 && count <= 5) intensity = 2;
                  else if (count > 5 && count <= 10) intensity = 3;
                  else if (count > 10) intensity = 4;

                  const colors = [
                    "border-ink-200 bg-[var(--color-surface)] dark:border-dark-border",
                    "border-transparent bg-[#DCE9D7] dark:bg-[#26331F]",
                    "border-transparent bg-[#B6D0AC] dark:bg-[#33462A]",
                    "border-transparent bg-[#8AB37D] dark:bg-[#4A6339]",
                    "border-transparent bg-[#5D8850] dark:bg-[#6C8F58]",
                  ];
                  
                  return (
                    <div 
                      key={dateStr} 
                      className={`flex h-9 items-center justify-center rounded border text-[0.75rem] font-medium transition-colors sm:h-11 ${colors[intensity]} ${intensity > 2 ? 'text-white' : 'text-ink-600 dark:text-ink-200'}`}
                      title={`${count} activities on ${date.toLocaleDateString()}`}
                    >
                      {date.getDate()}
                    </div>
                  )
                });
              })()}
              </div>
            </div>

            <div className="mt-5 flex items-center justify-between border-t border-ink-200 pt-3 text-[0.6875rem] text-ink-400 dark:border-dark-border dark:text-ink-400">
              <span>Less</span>
              <div className="flex gap-1.5">
                <div className="h-3 w-3 rounded border border-ink-200 bg-[var(--color-surface)] dark:border-dark-border"></div>
                <div className="h-3 w-3 rounded bg-[#DCE9D7] dark:bg-[#26331F]"></div>
                <div className="h-3 w-3 rounded bg-[#B6D0AC] dark:bg-[#33462A]"></div>
                <div className="h-3 w-3 rounded bg-[#8AB37D] dark:bg-[#4A6339]"></div>
                <div className="h-3 w-3 rounded bg-[#5D8850] dark:bg-[#6C8F58]"></div>
              </div>
              <span>More</span>
            </div>
          </div>
        </div>

        {/* Client Reviews */}
        <div className="mt-8 border-t border-ink-200 pt-7 dark:border-dark-border">
          <h3 className="section-title mb-4">Client reviews <span className="ml-1 font-normal text-ink-500 dark:text-ink-400">({reviews?.length || 0})</span></h3>
          {reviews && reviews.length > 0 ? (
            <div className="space-y-4">
              {reviews.map((review: any) => (
                <div key={review._id} className="rounded-md border border-ink-200 bg-[var(--color-surface)] p-4 dark:border-dark-border">
                  <div className="mb-2 flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <div className="flex h-7 w-7 items-center justify-center rounded-full bg-ink-100 text-[0.75rem] font-semibold text-ink-700 dark:bg-dark-surface-2 dark:text-ink-100">
                        {review.reviewerName.charAt(0)}
                      </div>
                      <span className="text-[0.875rem] font-medium text-ink-900 dark:text-ink-50">{review.reviewerName}</span>
                    </div>
                    <div className="flex gap-0.5">
                      {Array.from({ length: 5 }).map((_, i) => (
                        <Star key={i} className={`w-4 h-4 ${i < review.rating ? 'text-yellow-400 fill-current' : 'text-gray-300 dark:text-gray-600'}`} />
                      ))}
                    </div>
                  </div>
                  <p className="mt-2 text-[0.8125rem] leading-relaxed text-ink-600 dark:text-ink-300">{review.comment}</p>
                </div>
              ))}
            </div>
          ) : (
            <p className="rounded-md border border-dashed border-ink-300 p-6 text-center text-[0.8125rem] text-ink-500 dark:border-dark-border dark:text-ink-400">
              No reviews yet. Be the first to hire and review.
            </p>
          )}
        </div>

        {/* Portfolio Section */}
        <div className="mt-8 border-t border-ink-200 pt-7 dark:border-dark-border">
          <h3 className="section-title mb-4">Portfolio</h3>
          {profile.portfolioItems && profile.portfolioItems.length > 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
              {profile.portfolioItems.map((item: any) => (
                <div key={item.id} className="group flex flex-col overflow-hidden rounded-md border border-ink-200 bg-[var(--color-surface)] transition-colors hover:border-ink-300 dark:border-dark-border dark:hover:border-line-strong">
                  {item.imageUrl ? (
                    <img 
                      src={item.imageUrl} 
                      alt={item.title} 
                      className="w-full h-40 object-cover" 
                      onError={(e) => { e.currentTarget.src = '/default-avatar.png'; }}
                    />
                  ) : (
                    <div className="flex h-36 w-full items-center justify-center border-b border-ink-200 bg-ink-50 dark:border-dark-border dark:bg-dark-surface-2">
                      <ImageIcon className="h-7 w-7 text-ink-300 dark:text-ink-400" strokeWidth={1.5} />
                    </div>
                  )}
                                      <div className="flex flex-1 flex-col p-4">
                    <h4 className="text-[0.875rem] font-semibold text-ink-900 dark:text-ink-50">{item.title}</h4>
                    <p className="mt-1.5 line-clamp-3 flex-1 text-[0.8125rem] leading-relaxed text-ink-500 dark:text-ink-400">{item.description}</p>
                    {item.link && (
                      <a href={item.link.startsWith('http') ? item.link : `https://${item.link}`} target="_blank" rel="noopener noreferrer" className="mt-3 flex items-center gap-1 text-[0.8125rem] font-medium text-accent hover:underline dark:text-[var(--color-accent)]">
                        <ExternalLink className="w-4 h-4" />
                        View Project
                      </a>
                    )}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="rounded-md border border-dashed border-ink-300 p-6 text-center text-[0.8125rem] text-ink-500 dark:border-dark-border dark:text-ink-400">
              No portfolio items added yet.
            </p>
          )}
        </div>

        {/* Services Offered (Gigs) */}
        {gigs && gigs.length > 0 && (
          <div className="mt-8 border-t border-ink-200 pt-7 dark:border-dark-border">
          <h3 className="section-title mb-4">Services offered</h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {gigs.map((gig: any) => (
                <div key={gig._id} className="rounded-md border border-ink-200 bg-[var(--color-surface)] p-4 transition-colors hover:border-ink-300 dark:border-dark-border dark:hover:border-line-strong">
                  <div className="mb-1.5 flex items-start justify-between gap-3">
                    <h4 className="line-clamp-1 text-[0.875rem] font-semibold text-ink-900 dark:text-ink-50">{gig.title}</h4>
                    <span className="shrink-0 text-[0.875rem] font-semibold text-ink-900 dark:text-ink-50">₹{gig.basePrice}</span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-[0.8125rem] leading-relaxed text-ink-500 dark:text-ink-400">{gig.description}</p>
                  <div className="mt-3 flex items-center justify-between gap-2 border-t border-ink-200 pt-3 text-[0.75rem] text-ink-500 dark:border-dark-border dark:text-ink-400">
                    <span className="flex items-center gap-1"><Clock className="h-3.5 w-3.5" strokeWidth={1.75} /> {gig.deliveryTime} days</span>
                    {profile.isPayoutReady ? (
                      <button
                        onClick={() => setHireGig(gig)}
                        className="btn-primary btn-sm"
                      >
                        Hire now
                      </button>
                    ) : (
                      <span className="max-w-[60%] text-right text-[0.6875rem] leading-snug text-ink-500 dark:text-ink-400">
                        Payout setup pending — this freelancer must finish Razorpay payout
                        onboarding before they can be hired.
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Completed Projects Catalog */}
        <div className="mt-8 border-t border-ink-200 pt-7 dark:border-dark-border">
          <div className="mb-4 flex items-center justify-between gap-3">
            <h3 className="section-title">Completed projects</h3>
            <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-500 dark:text-ink-400">
              {completedProjects.length} project{completedProjects.length !== 1 ? "s" : ""}
            </span>
          </div>
          {completedProjects.length > 0 ? (
            <div className="grid md:grid-cols-2 gap-4">
              {completedProjects.map((project: any) => (
                <div key={project._id} className="flex flex-col rounded-md border border-ink-200 bg-[var(--color-surface)] p-4 dark:border-dark-border">
                  <div className="mb-1.5 flex items-start justify-between gap-2">
                    <h4 className="line-clamp-1 text-[0.875rem] font-semibold text-ink-900 dark:text-ink-50">{project.title}</h4>
                    <span className="badge-success shrink-0">Completed</span>
                  </div>
                  <p className="mt-1 line-clamp-2 flex-1 text-[0.8125rem] leading-relaxed text-ink-500 dark:text-ink-400">{project.description}</p>
                  
                  {project.review && (
                    <div className="mt-3 rounded border border-ink-200 bg-ink-50 p-3 dark:border-dark-border dark:bg-dark-surface-2">
                      <div className="flex items-center gap-1.5 mb-1">
                        <div className="flex gap-0.5">
                          {Array.from({ length: 5 }).map((_, i) => (
                            <Star key={i} className={`w-3.5 h-3.5 ${i < project.review.rating ? 'text-yellow-400 fill-current' : 'text-gray-300 dark:text-gray-600'}`} />
                          ))}
                        </div>
                        <span className="text-xs font-semibold text-gray-700 dark:text-gray-300 ml-1">Client Review</span>
                      </div>
                      <p className="text-sm text-gray-600 dark:text-ink-400 italic">"{project.review.comment}"</p>
                    </div>
                  )}

                <div className="mt-3 flex justify-end border-t border-ink-200 pt-3 dark:border-dark-border">
                  <span className="chip">{project.category}</span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="rounded-md border border-dashed border-ink-300 p-6 text-center text-[0.8125rem] text-ink-500 dark:border-dark-border dark:text-ink-400">
              This freelancer hasn't completed any platform projects yet.
            </p>
          )}
        </div>

      </div>
      {hireGig && <DirectHireModal gig={hireGig} onClose={() => setHireGig(null)} />}
    </div>
  );
}

function DirectHireModal({ gig, onClose }: { gig: any, onClose: () => void }) {
  const createDirectOrder = useMutation(api.projects.createDirectOrder);
  const createRazorpayOrder = useAction(api.paymentActions.createRazorpayOrder);
  const razorpayReady = useRazorpayScript();
  const price = gig.basePrice;
  const deliveryTime = gig.deliveryTime;

  const [formData, setFormData] = useState({
    title: `Direct Order: ${gig.title}`,
    description: `I would like to hire you for your service "${gig.title}". Here are my specific requirements:\n\n`,
  });
  const [isLoading, setIsLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const razorpayKeyId = import.meta.env.VITE_RAZORPAY_KEY_ID as string;
    if (!razorpayKeyId) {
      toast.error("Payment system is not configured. Please contact support.");
      return;
    }
    if (!razorpayReady || !window.Razorpay) {
      toast.error("Payment system is still loading. Please wait a moment and try again.");
      return;
    }

    setIsLoading(true);
    try {
      const orderId = await trackWhenSucceeded(
        createDirectOrder({
          freelancerId: gig.freelancerId,
          gigId: gig._id,
          title: formData.title,
          description: formData.description,
        }),
        analyticsEvents.orderCreated("direct_hire")
      );

      const razorpayOrderId = await createRazorpayOrder({ orderId });

      const options = {
        key: razorpayKeyId,
        amount: Math.round(price * 100),
        currency: "INR",
        name: RAZORPAY_CHECKOUT_NAME,
        description: "Escrow Payment for Direct Order",
        order_id: razorpayOrderId,
        handler: async function (response: any) {
          toast.success("Payment received! Your order will activate shortly.", { duration: 6000 });
          onClose();
        },
        theme: { color: RAZORPAY_THEME_COLOR },
      };

      const rzp = new window.Razorpay(options);
      rzp.open();
    } catch (err: any) {
      toast.error(err.message || "Failed to initiate direct hire");
      console.error(err);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-content max-w-lg" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Hire for a gig">
        <div className="modal-header items-center">
          <div className="min-w-0">
            <h2 className="text-[1.0625rem] font-semibold text-ink-900 dark:text-ink-50">Hire for this service</h2>
            <p className="mt-0.5 truncate text-[0.75rem] text-ink-500 dark:text-ink-400">{gig.title}</p>
          </div>
          <button onClick={onClose} className="btn-icon btn-icon-sm -mr-1.5" aria-label="Close">
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>
        <form onSubmit={handleSubmit}>
          <div className="modal-body space-y-4">
          <div>
            <label className="field-label">Order title</label>
            <input required type="text" value={formData.title} onChange={(e) => setFormData(prev => ({...prev, title: e.target.value}))} className="input-field" />
          </div>
          <div>
            <label className="field-label">Requirements & instructions</label>
            <textarea required rows={4} value={formData.description} onChange={(e) => setFormData(prev => ({...prev, description: e.target.value}))} className="input-field" />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="field-label" htmlFor="direct-hire-price">Price (₹)</label>
              <input id="direct-hire-price" readOnly value={price} aria-readonly="true" className="input-field bg-ink-50 dark:bg-dark-surface-2" />
            </div>
            <div>
              <label className="field-label" htmlFor="direct-hire-delivery">Delivery (days)</label>
              <input id="direct-hire-delivery" readOnly value={deliveryTime} aria-readonly="true" className="input-field bg-ink-50 dark:bg-dark-surface-2" />
            </div>
          </div>
          <div className="flex gap-3 rounded-md border border-ink-200 bg-ink-50 p-4 text-[0.8125rem] dark:border-dark-border dark:bg-dark-surface-2">
            <Lock className="mt-0.5 h-4 w-4 flex-shrink-0 text-ink-500 dark:text-ink-400" strokeWidth={1.75} />
            <div>
              <p className="mb-1 font-medium text-ink-900 dark:text-ink-100">Secure escrow payment</p>
              <p className="leading-relaxed text-ink-500 dark:text-ink-400">Your ₹{price} payment is held in escrow and released to the freelancer only after you approve the delivered work.</p>
            </div>
          </div>
          </div>
          <div className="modal-footer flex-col items-stretch gap-3">
            <button type="submit" disabled={isLoading || !razorpayReady} className="btn-primary btn-lg w-full">
              {isLoading ? "Processing…" : !razorpayReady ? "Loading payment…" : `Pay ₹${price.toLocaleString("en-IN")} & start order`}
            </button>
            <PaymentMethodBadges />
          </div>
        </form>
      </div>
    </div>
  );
}

function PostProjectForm() {
  const [formData, setFormData] = useState({
    title: "",
    description: "",
    category: "",
    skills: [] as string[],
    deadline: "",
  });

  const categories = useQuery(api.categories.getCategories, {}) || [];
  const createProject = useMutation(api.projects.createProject);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    
    if (!formData.deadline) {
      toast.error("Please select a deadline");
      return;
    }

    try {
      await createProject({
        title: formData.title,
        description: formData.description,
        category: formData.category,
        deadline: new Date(formData.deadline).getTime(),
        skills: formData.skills,
      });

      toast.success("Project posted successfully!");
      track("project_posted", { category: formData.category });
      
      // Reset form
      setFormData({
        title: "",
        description: "",
        category: "",
        skills: [],
        deadline: "",
      });
    } catch (error: any) {
      const message = String(error?.message || "")
        .replace(/^\[CONVEX [^\]]*\]\s*(\[Request ID: [^\]]*\]\s*)?Server Error\s*/i, "")
        .replace(/^Uncaught Error:\s*/i, "")
        .split("\n")[0];
      toast.error(message || "Failed to post project");
      console.error(error);
    }
  };

  const addSkill = (skill: string) => {
    if (skill && !formData.skills.includes(skill)) {
      setFormData(prev => ({
        ...prev,
        skills: [...prev.skills, skill]
      }));
    }
  };

  const removeSkill = (skill: string) => {
    setFormData(prev => ({
      ...prev,
      skills: prev.skills.filter(s => s !== skill)
    }));
  };

  // Get minimum date (today)
  const today = new Date().toISOString().split('T')[0];

  return (
    <div className="card p-5 sm:p-6">
      <div className="mb-5 border-b border-ink-200 pb-4 dark:border-dark-border">
        <h2 className="section-title">Project brief</h2>
        <p className="section-note mt-0.5">The clearer the brief, the better the proposals.</p>
      </div>
      <form onSubmit={handleSubmit} className="space-y-5">
          <div>
            <label className="field-label">
              Project Title *
            </label>
            <input
              type="text"
              required
              value={formData.title}
              onChange={(e) => setFormData(prev => ({ ...prev, title: e.target.value }))}
              placeholder="e.g., Build a responsive website for my startup"
              className="input-field"
            />
          </div>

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
                <option key={category._id} value={category.name}>
                  {category.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="field-label">
              Project Description *
            </label>
            <textarea
              required
              value={formData.description}
              onChange={(e) => setFormData(prev => ({ ...prev, description: e.target.value }))}
              rows={6}
              placeholder="Describe your project in detail. Include requirements, deliverables, and any specific preferences..."
              className="input-field min-h-[120px] resize-y"
            />
          </div>

          <div>
            <label className="field-label">
              Project Deadline *
            </label>
            <input
              type="date"
              required
              min={today}
              value={formData.deadline}
              onChange={(e) => setFormData(prev => ({ ...prev, deadline: e.target.value }))}
              className="input-field"
            />
          </div>

          <div>
            <label className="field-label">
              Required Skills
            </label>
            <div className="flex flex-wrap gap-2 mb-2.5">
              {formData.skills.map((skill) => (
                <span
                  key={skill}
                  className="chip gap-1"
                >
                  <span>{skill}</span>
                  <button
                    type="button"
                    onClick={() => removeSkill(skill)}
                    className="text-ink-400 transition-colors hover:text-ink-900 dark:hover:text-ink-50"
                    aria-label={`Remove ${skill}`}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
            <input
              type="text"
              placeholder="Add a skill and press Enter"
              onKeyPress={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addSkill(e.currentTarget.value);
                  e.currentTarget.value = "";
                }
              }}
              className="input-field"
            />
          </div>

          <div className="rounded-md border border-ink-200 bg-ink-50 p-4 dark:border-dark-border dark:bg-dark-surface-2">
            <h4 className="mb-2 text-[0.8125rem] font-medium text-ink-900 dark:text-ink-100">Tips for a successful project</h4>
            <ul className="space-y-1.5 text-[0.75rem] leading-relaxed text-ink-500 dark:text-ink-400">
              <li>· Be specific about your requirements and deliverables</li>
              <li>· Set a realistic budget and timeline</li>
              <li>· Include examples or references if possible</li>
              <li>· Respond promptly to freelancer questions</li>
            </ul>
          </div>

          <button type="submit" className="btn-primary btn-lg w-full">
            Post project
          </button>
        </form>
    </div>
  );
}
