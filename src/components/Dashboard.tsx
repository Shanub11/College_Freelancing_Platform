import { useState, useEffect, useRef, Suspense, lazy, useCallback } from "react";
import { useQuery, useMutation, usePaginatedQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { SignOutButton } from "../SignOutButton";
import { toast } from "sonner";
import { identifyUser, resetAnalytics, track } from "../lib/analytics";
import { useTheme } from "../hooks/useTheme";
import { useNavigate, useLocation, useSearchParams } from "react-router-dom";
import { useImageUpload } from "../hooks/useImageUpload";
import { scrollBehavior } from "../lib/motion";
import { UserProfile } from "./UserProfile";
import { ProfileProgressionTab } from "./ProfileProgressionTab";
import { AccountSettings } from "./AccountSettings";
import {
  Settings,
  Search,
  Briefcase,
  Clipboard,
  IndianRupee,
  User,
  Headset,
  Shield,
  Plus,
  X,
  CheckCircle2,
  Bell,
  MessageSquare,
  Menu,
  LifeBuoy,
  TrendingUp,
  Sun,
  Moon,
} from "lucide-react";

function ThemeToggleBtn() {
  const { resolvedTheme, toggleTheme } = useTheme();
  return (
    <button
      onClick={toggleTheme}
      className="btn-icon"
      aria-label={resolvedTheme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
      title={resolvedTheme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
    >
      {resolvedTheme === "dark" ? (
        <Sun className="h-[18px] w-[18px]" strokeWidth={1.75} />
      ) : (
        <Moon className="h-[18px] w-[18px]" strokeWidth={1.75} />
      )}
    </button>
  );
}

const GigBrowser = lazy(() => import("./GigBrowser").then(m => ({ default: m.GigBrowser })));
const FreelancerDashboard = lazy(() => import("./FreelancerDashboard").then(m => ({ default: m.FreelancerDashboard })));
const ClientDashboard = lazy(() => import("./ClientDashboard").then(m => ({ default: m.ClientDashboard })));
const AdminDashboard = lazy(() => import("./AdminDashboard").then(m => ({ default: m.AdminDashboard })));
const VerificationUpload = lazy(() => import("./VerificationUpload").then(m => ({ default: m.VerificationUpload })));
const ChatInterface = lazy(() => import("./Chat").then(m => ({ default: m.ChatInterface })));
const ContactPage = lazy(() => import("./ContactPage").then(m => ({ default: m.ContactPage })));

import { Id } from "../../convex/_generated/dataModel";
import type { AppProfile, ChatOpenData } from "@/lib/profileTypes";

function SidebarIcon({ name }: { name: string }) {
  const cls = "w-[18px] h-[18px]";
  switch (name) {
    case "settings": return <Settings className={cls} strokeWidth={1.75} />;
    case "search": return <Search className={cls} strokeWidth={1.75} />;
    case "briefcase": return <Briefcase className={cls} strokeWidth={1.75} />;
    case "clipboard": return <Clipboard className={cls} strokeWidth={1.75} />;
    case "currency": return <IndianRupee className={cls} strokeWidth={1.75} />;
    case "user": return <User className={cls} strokeWidth={1.75} />;
    case "headset": return <Headset className={cls} strokeWidth={1.75} />;
    case "life-buoy": return <LifeBuoy className={cls} strokeWidth={1.75} />;
    case "shield": return <Shield className={cls} strokeWidth={1.75} />;
    case "plus": return <Plus className={cls} strokeWidth={1.75} />;
    case "trending-up": return <TrendingUp className={cls} strokeWidth={1.75} />;
    default: return <Settings className={cls} strokeWidth={1.75} />;
  }
}

interface DashboardProps {
  profile: AppProfile;
  initialTab?: string;
}

export function Dashboard({ profile, initialTab }: DashboardProps) {
  // Check if user is admin
  const isAdmin = useQuery(api.profiles.checkIsAdmin);
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();

  // Derive active tab from URL query param — single source of truth.
  const activeTab = searchParams.get("tab") ?? initialTab ?? null;

  const setActiveTab = useCallback((tab: string) => {
    setSearchParams((prev) => {
      prev.set("tab", tab);
      return prev;
    }, { replace: false });
  }, [setSearchParams]);

  const [showProfilePhotoModal, setShowProfilePhotoModal] = useState(false);
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const [isScrolled, setIsScrolled] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);

  const verificationStatus = useQuery(api.profiles.getVerificationStatus);

  // Profile picture upload via shared hook
  const updateProfile = useMutation(api.profiles.updateProfile);
  const { fileInputRef, isUploading: isUploadingPhoto, handleFileChange } = useImageUpload({
    category: "profile_image",
    onSuccess: async (storageId) => {
      await updateProfile({ profilePicture: storageId as Id<"_storage"> });
      toast.success("Profile picture updated!");
    },
  });

  // Notifications
  const notifications = useQuery(api.proposals.getNotifications, {});
  const markAsRead = useMutation(api.proposals.markAsRead);
  const markAllAsRead = useMutation(api.proposals.markAllAsRead);
  const [showNotifications, setShowNotifications] = useState(false);
  const unreadCount = (notifications || []).filter((n: any) => !n.isRead).length;

  // Chat state
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [chatInitData, setChatInitData] = useState<ChatOpenData | null>(null);

  // Notification deep link: /dashboard?chat=1 opens the chat modal, then the
  // flag is consumed so closing the modal and refreshing does not reopen it.
  useEffect(() => {
    if (searchParams.get("chat") === "1") {
      setIsChatOpen(true);
      setSearchParams((prev) => {
        prev.delete("chat");
        return prev;
      }, { replace: true });
    }
  }, [searchParams, setSearchParams]);
  const { results: conversations } = usePaginatedQuery(api.chat.getConversations, {}, { initialNumItems: 20 });
  const totalUnread = (conversations || []).reduce((acc, c) => acc + c.unreadCount, 0);

  // Scroll effect for header
  useEffect(() => {
    const handleScroll = () => {
      setIsScrolled(window.scrollY > 10);
    };
    window.addEventListener("scroll", handleScroll);
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  // Identify user in PostHog on login
  useEffect(() => {
    const hasLogged = sessionStorage.getItem("hasLoggedLogin");
    if (!hasLogged && profile) {
      sessionStorage.setItem("hasLoggedLogin", "true");
      identifyUser(profile.userId, {
        userType: profile.userType,
      });
      track("user_logged_in");
    }
  }, [profile]);

  // Set default tab after isAdmin resolves — only if no ?tab= param is already in the URL
  useEffect(() => {
    if (isAdmin !== undefined && !searchParams.get("tab")) {
      const stateTab = location.state?.activeTab;
      setActiveTab(initialTab || stateTab || (isAdmin ? "admin" : "browse"));
    }
  }, [isAdmin]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleOpenSupport = (orderId?: string, projectId?: string) => {
    // Keep both references so the contact form can tie the ticket back to the
    // exact order/project instead of dropping the context.
    navigate("/contact", { state: { projectId, orderId } });
  };

  let tabs: { id: string; label: string; icon: string }[] = [];
  if (profile.userType === "admin") {
    tabs = [{ id: "admin", label: "Admin Panel", icon: "settings" }];
  } else if (profile.userType === "freelancer") {
    tabs = [
      { id: "browse", label: "Browse Projects", icon: "search" },
      { id: "my-gigs", label: "My Gigs", icon: "briefcase" },
      { id: "orders", label: "Orders", icon: "clipboard" },
      { id: "earnings", label: "Earnings", icon: "currency" },
      { id: "progression", label: "Progression", icon: "trending-up" },
      { id: "profile", label: "My Profile", icon: "user" },
      { id: "settings", label: "Account Settings", icon: "settings" },
      { id: "contact", label: "Help & Support", icon: "life-buoy" },
    ];
    // If freelancer is not verified, add verification tab
    if (!profile.isVerified) {
      tabs.unshift({ id: "verification", label: "Verify Account", icon: "shield" });
    }
  } else { // client
    tabs = [
      { id: "browse", label: "Browse Services", icon: "search" },
      { id: "projects", label: "My Projects", icon: "clipboard" },
      { id: "orders", label: "Orders", icon: "briefcase" },
      { id: "post-project", label: "Post Project", icon: "plus" },
      { id: "profile", label: "My Profile", icon: "user" },
      { id: "settings", label: "Account Settings", icon: "settings" },
      { id: "contact", label: "Help & Support", icon: "life-buoy" },
    ];
  }

  const handleTabClick = (tab: { id: string }) => {
    if (tab.id === "contact") {
      navigate("/contact");
    } else if (location.pathname !== "/dashboard") {
      navigate(`/dashboard?tab=${tab.id}`);
    } else {
      setActiveTab(tab.id);
    }
    setIsSidebarOpen(false);
  };

  const initials = `${profile.firstName?.[0] ?? ""}${profile.lastName?.[0] ?? ""}`.toUpperCase();

  return (
    <div className="min-h-screen bg-[#F7F5EF] dark:bg-dark-bg transition-colors">
      {/* Header */}
      <header
        className={`sticky top-0 z-50 border-b bg-[#F7F5EF]/92 dark:bg-dark-bg/92 backdrop-blur-md transition-colors duration-200 ${
          isScrolled ? "border-ink-200 dark:border-dark-border" : "border-transparent"
        }`}
      >
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex h-16 items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              {/* Hamburger menu - only visible on mobile */}
              <button
                className="btn-icon -ml-1 md:hidden"
                onClick={() => setIsSidebarOpen(true)}
                aria-label="Open navigation menu"
              >
                <Menu className="h-5 w-5" strokeWidth={1.75} />
              </button>

              <div
                className="flex shrink-0 cursor-pointer items-center gap-2.5 transition-opacity hover:opacity-75"
                onClick={() => window.scrollTo({ top: 0, behavior: scrollBehavior() })}
                title="Go to top"
              >
                <div className="flex h-8 w-8 items-center justify-center rounded bg-ink-900 dark:bg-ink-50">
                  <span className="pt-0.5 font-display text-[15px] text-[#F7F5EF] dark:text-ink-900">CG</span>
                </div>
                <span className="hidden font-display text-[1.3rem] leading-none text-ink-900 dark:text-ink-50 sm:block">
                  CollegeGig
                </span>
              </div>

              <span className="mx-1 hidden h-5 w-px bg-ink-200 dark:bg-dark-border lg:block" aria-hidden="true" />

              <div className="hidden items-center gap-2 lg:flex">
                {profile.userType === "freelancer" && !profile.isVerified && (
                  <span
                    className={
                      verificationStatus?.status === "pending"
                        ? "badge-warning"
                        : verificationStatus?.status === "rejected"
                          ? "badge-danger"
                          : "badge-neutral"
                    }
                  >
                    {verificationStatus?.status === "pending"
                      ? "Verification pending"
                      : verificationStatus?.status === "rejected"
                        ? "Verification rejected"
                        : "Unverified"}
                  </span>
                )}

                {profile.userType === "freelancer" && profile.isVerified && (
                  <span className="badge-success">
                    <CheckCircle2 className="h-3 w-3" />
                    Verified student
                  </span>
                )}

                {isAdmin && (
                  <span className="badge-neutral">
                    <Shield className="h-3 w-3" />
                    Admin
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1 sm:gap-1.5">
              <ThemeToggleBtn />

              <button
                onClick={() => { setChatInitData(null); setIsChatOpen(true); }}
                aria-label={totalUnread > 0 ? `Messages (${totalUnread} unread)` : "Messages"}
                className="btn-icon relative"
              >
                <MessageSquare className="h-[18px] w-[18px]" strokeWidth={1.75} />
                {totalUnread > 0 && (
                  <span className="absolute right-1 top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-accent px-1 text-[10px] font-semibold leading-none text-white">
                    {totalUnread > 9 ? "9+" : totalUnread}
                  </span>
                )}
              </button>

              <div className="relative">
                <button
                  aria-label={unreadCount > 0 ? `Notifications (${unreadCount} unread)` : "Notifications"}
                  className="btn-icon relative"
                  onClick={() => {
                    if (!showNotifications && unreadCount > 0) {
                      markAllAsRead();
                    }
                    setShowNotifications(!showNotifications);
                  }}
                >
                  <Bell className="h-[18px] w-[18px]" strokeWidth={1.75} />
                  {unreadCount > 0 && (
                    <span className="absolute right-1 top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-accent px-1 text-[10px] font-semibold leading-none text-white">
                      {unreadCount > 9 ? "9+" : unreadCount}
                    </span>
                  )}
                </button>

                {showNotifications && (
                  <div className="menu-panel w-[19rem] sm:w-80" role="menu">
                    <div className="menu-header flex items-center justify-between">
                      <h3 className="text-[0.8125rem] font-semibold text-ink-900 dark:text-ink-50">Notifications</h3>
                      <button
                        onClick={() => setShowNotifications(false)}
                        className="btn-icon btn-icon-sm -mr-1.5"
                        aria-label="Close notifications"
                      >
                        <X className="h-4 w-4" strokeWidth={1.75} />
                      </button>
                    </div>
                    <div className="max-h-96 overflow-y-auto">
                      {!notifications ? (
                        <div className="px-4 py-6 text-center text-[0.8125rem] text-ink-500 dark:text-ink-400">
                          Loading…
                        </div>
                      ) : notifications.length === 0 ? (
                        <div className="px-4 py-8 text-center text-[0.8125rem] text-ink-500 dark:text-ink-400">
                          You&apos;re all caught up.
                        </div>
                      ) : (
                        notifications.map((n: any) => (
                          <button
                            key={n._id}
                            type="button"
                            className="block w-full border-b border-ink-200/70 px-4 py-3 text-left transition-colors last:border-b-0 hover:bg-ink-50 dark:border-dark-border dark:hover:bg-dark-surface-2"
                            onClick={() => {
                              if (!n.isRead) markAsRead({ notificationId: n._id });
                              setShowNotifications(false);
                              if (n.link) navigate(n.link);
                            }}
                          >
                            <p className={`text-[0.8125rem] leading-snug ${!n.isRead ? "font-medium text-ink-900 dark:text-ink-50" : "text-ink-600 dark:text-ink-300"}`}>
                              {n.message}
                            </p>
                            <span className="mt-1 block font-mono text-[10px] uppercase tracking-[0.1em] text-ink-500 dark:text-ink-400">
                              {new Date(n._creationTime).toLocaleDateString()}
                            </span>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>

              <span className="mx-1 hidden h-5 w-px bg-ink-200 dark:bg-dark-border sm:block" aria-hidden="true" />

              <div className="relative">
                <button
                  type="button"
                  aria-label="Account menu"
                  aria-expanded={showProfileMenu}
                  className="flex items-center gap-2 rounded-md py-1 pl-1 pr-1.5 transition-colors hover:bg-ink-100 dark:hover:bg-dark-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35 focus-visible:ring-offset-2 focus-visible:ring-offset-[#F7F5EF] dark:focus-visible:ring-offset-[#12120E]"
                  onClick={() => setShowProfileMenu(!showProfileMenu)}
                >
                  {profile.profilePictureUrl ? (
                    <img
                      src={profile.profilePictureUrl}
                      alt="Profile"
                      className="h-8 w-8 rounded-full border border-ink-200 object-cover dark:border-dark-border"
                      onError={(e) => { e.currentTarget.src = '/default-avatar.png'; }}
                    />
                  ) : (
                    <span className="flex h-8 w-8 items-center justify-center rounded-full bg-ink-100 text-[0.75rem] font-semibold text-ink-700 dark:bg-dark-surface-2 dark:text-ink-100">
                      {initials || <User className="h-4 w-4" strokeWidth={1.75} />}
                    </span>
                  )}
                </button>

                {showProfileMenu && (
                  <div className="menu-panel w-60" role="menu">
                    <div className="menu-header">
                      <p className="truncate text-[0.8125rem] font-semibold text-ink-900 dark:text-ink-50">
                        {profile.firstName} {profile.lastName}
                      </p>
                      <p className="mt-0.5 flex items-center gap-1.5 text-[0.75rem] capitalize text-ink-500 dark:text-ink-400">
                        {profile.userType}
                        {profile.userType === "freelancer" && (
                          <span className={profile.isVerified ? "text-[var(--success-fg)]" : "text-[var(--warning-fg)]"}>
                            · {profile.isVerified ? "Verified" : "Unverified"}
                          </span>
                        )}
                        {profile.userType === "admin" && <span>· Admin</span>}
                      </p>
                    </div>
                    <div className="py-1">
                      <button
                        onClick={() => {
                          setActiveTab("profile");
                          setShowProfileMenu(false);
                        }}
                        className="menu-item"
                        role="menuitem"
                      >
                        <User className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
                        View profile
                      </button>
                      <div className="my-1 border-t border-ink-200 dark:border-dark-border" />
                      <div
                        onClickCapture={() => {
                          sessionStorage.removeItem("hasLoggedLogin");
                          resetAnalytics(); // Clear analytics session on logout
                        }}
                      >
                        <SignOutButton />
                      </div>
                    </div>
                  </div>
                )}

                <input
                  type="file"
                  ref={fileInputRef}
                  className="hidden"
                  accept="image/*"
                  onChange={handleFileChange}
                  disabled={isUploadingPhoto}
                />
              </div>
            </div>
          </div>
        </div>
      </header>

      {/* Mobile sidebar backdrop overlay */}
      {isSidebarOpen && (
        <div
          className="fixed inset-0 z-[55] bg-ink-900/40 md:hidden"
          onClick={() => setIsSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      <div className="mx-auto max-w-7xl px-4 py-7 sm:px-6 lg:px-8 lg:py-9">
        <div className="flex gap-8">
          {/* Sidebar - slides in on mobile, static on desktop */}
          <aside
            className={`
              fixed inset-y-0 left-0 z-[60] flex h-full w-[17.5rem] flex-col
              border-r border-ink-200 bg-white dark:border-dark-border dark:bg-dark-surface
              md:border-0 md:shadow-none
              transition-transform duration-300 ease-out
              ${isSidebarOpen ? "translate-x-0" : "-translate-x-full"}
              md:sticky md:top-24 md:z-10 md:h-auto md:w-56 md:shrink-0 md:translate-x-0 md:self-start
              md:bg-transparent md:dark:bg-transparent
            `}
          >
            {/* Mobile sidebar header with close button */}
            <div className="flex items-center justify-between border-b border-ink-200 px-4 py-3.5 dark:border-dark-border md:hidden">
              <div className="flex items-center gap-2.5">
                <div className="flex h-7 w-7 items-center justify-center rounded bg-ink-900 dark:bg-ink-50">
                  <span className="pt-0.5 font-display text-xs text-[#F7F5EF] dark:text-ink-900">CG</span>
                </div>
                <span className="text-[0.9375rem] font-semibold text-ink-900 dark:text-ink-50">CollegeGig</span>
              </div>
              <button
                onClick={() => setIsSidebarOpen(false)}
                className="btn-icon"
                aria-label="Close navigation menu"
              >
                <X className="h-5 w-5" strokeWidth={1.75} />
              </button>
            </div>

            <nav
              aria-label="Dashboard sections"
              className="flex flex-1 flex-col justify-between overflow-y-auto border-ink-200 bg-transparent p-2.5 pb-safe-area-inset-bottom no-scrollbar dark:border-dark-border md:h-[calc(100vh-8rem)] md:min-h-[480px] md:rounded-container md:border md:bg-[var(--color-surface)] md:pb-2.5 md:dark:bg-dark-surface"
            >
              <div className="space-y-0.5">
                <p className="px-3 pb-1.5 pt-1 font-mono text-[10px] uppercase tracking-[0.14em] text-ink-500 dark:text-ink-400">
                  Workspace
                </p>
                {tabs.filter(t => t.id !== "profile" && t.id !== "contact").map((tab) => (
                  <button
                    key={tab.id}
                    onClick={() => handleTabClick(tab)}
                    aria-current={activeTab === tab.id ? "page" : undefined}
                    className={`nav-item ${activeTab === tab.id ? "nav-item-active" : ""}`}
                  >
                    <SidebarIcon name={tab.icon} />
                    <span>{tab.label}</span>
                  </button>
                ))}
              </div>

              <div className="mt-auto space-y-0.5 border-t border-ink-200 pt-3 dark:border-dark-border">
                {tabs.filter(t => t.id === "profile" || t.id === "contact").map((tab) => (
                  <button
                    key={tab.id}
                    onClick={() => handleTabClick(tab)}
                    aria-current={activeTab === tab.id ? "page" : undefined}
                    className={`nav-item ${activeTab === tab.id ? "nav-item-active" : ""}`}
                  >
                    <SidebarIcon name={tab.icon} />
                    <span>{tab.label}</span>
                  </button>
                ))}
              </div>
            </nav>
          </aside>

          {/* Main Content */}
          <div className="min-w-0 flex-1">
            <div className="space-y-4">
              {profile.emailVerified === false && activeTab !== "settings" && (
                <div className="alert-warning">
                  <p>
                    <strong className="font-semibold">Verify your email</strong> to place orders and receive notifications.
                  </p>
                  <button
                    onClick={() => setActiveTab("settings")}
                    className="btn-sm btn-secondary self-start border-[var(--warning-bd)] bg-transparent text-[var(--warning-fg)] hover:bg-[var(--warning-bg)] sm:self-auto"
                  >
                    Verify now
                  </button>
                </div>
              )}
              {profile.userType === "freelancer" && !profile.isPayoutReady && activeTab !== "settings" && (
                <div className="alert-warning">
                  <p>
                    <strong className="font-semibold">Payout setup required.</strong> Finish Razorpay payout onboarding so
                    clients can hire you and released payments can reach your bank account.
                  </p>
                  <button
                    onClick={() => setActiveTab("settings")}
                    className="btn-sm btn-secondary self-start shrink-0 border-[var(--warning-bd)] bg-transparent text-[var(--warning-fg)] hover:bg-[var(--warning-bg)] sm:self-auto"
                  >
                    Complete payout setup
                  </button>
                </div>
              )}
            </div>

            <Suspense fallback={<div className="flex h-64 items-center justify-center"><div className="h-6 w-6 animate-spin rounded-full border-2 border-ink-200 border-t-ink-900 dark:border-dark-border dark:border-t-ink-100" /></div>}>
              {/* Show a loading state until the active tab is determined */}
              {!activeTab && (
                <div className="flex h-64 items-center justify-center">
                  <div className="h-6 w-6 animate-spin rounded-full border-2 border-ink-200 border-t-ink-900 dark:border-dark-border dark:border-t-ink-100" />
                </div>
              )}
              <div className="mt-1">
                {activeTab === "browse" && profile.userType === "freelancer" && <GigBrowser userType={profile.userType} />}
                {activeTab === "admin" && profile.userType === "admin" && <AdminDashboard profile={profile} adminId={profile.userId} onOpenChat={(data) => { setChatInitData(data); setIsChatOpen(true); }} />}
                {profile.userType === "freelancer" && (
                  <>
                    {activeTab === "verification" && <VerificationUpload profile={profile} />}
                    {activeTab === "my-gigs" && (
                      <FreelancerDashboard
                        profile={profile}
                        activeTab="gigs"
                        onOpenPayoutSetup={() => setActiveTab("settings")}
                      />
                    )}
                    {activeTab === "orders" && <FreelancerDashboard profile={profile} activeTab="orders" onOpenSupport={handleOpenSupport} />}
                    {activeTab === "earnings" && <FreelancerDashboard profile={profile} activeTab="earnings" />}
                    {activeTab === "progression" && <ProfileProgressionTab />}
                  </>
                )}
                {profile.userType === "client" && (
                  <>
                    {activeTab === "browse" && <ClientDashboard profile={profile} activeTab="browse-services" />}
                    {activeTab === "projects" && <ClientDashboard profile={profile} activeTab="projects" onOpenChat={(data) => { setChatInitData(data); setIsChatOpen(true); }} />}
                    {activeTab === "orders" && <ClientDashboard profile={profile} activeTab="orders" onOpenSupport={handleOpenSupport} />}
                    {activeTab === "post-project" && <ClientDashboard profile={profile} activeTab="post-project" />}
                  </>
                )}
                {activeTab === "profile" && <UserProfile profile={profile} onEditPhoto={() => setShowProfilePhotoModal(true)} />}
                {activeTab === "settings" && <AccountSettings profile={profile} />}
                {activeTab === "contact" && <ContactPage />}
              </div>
            </Suspense>
          </div>
        </div>
      </div>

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
          <div
            className="modal-content max-w-sm"
            role="dialog"
            aria-modal="true"
            aria-label="Profile photo"
            onClick={e => e.stopPropagation()}
          >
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
                {profile.profilePictureUrl ? (
                  <img
                    src={profile.profilePictureUrl}
                    alt="Profile"
                    className="h-44 w-44 rounded-full border border-ink-200 object-cover dark:border-dark-border"
                    onError={(e) => { e.currentTarget.src = '/default-avatar.png'; }}
                  />
                ) : (
                  <div className="flex h-44 w-44 items-center justify-center rounded-full border border-ink-200 bg-ink-100 text-4xl font-medium text-ink-500 dark:border-dark-border dark:bg-dark-surface-2 dark:text-ink-300">
                    {initials}
                  </div>
                )}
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
    </div>
  );
}
