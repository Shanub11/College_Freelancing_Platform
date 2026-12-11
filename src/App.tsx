import { Suspense, lazy } from "react";
import { BrowserRouter as Router, Routes, Route, Navigate } from "react-router-dom";
import { Authenticated, Unauthenticated, useQuery } from "convex/react";
import { api } from "../convex/_generated/api";
import { Toaster } from "sonner";
import AppErrorBoundary from "./components/AppErrorBoundary";
import { NetworkBanner } from "./components/NetworkBanner";
import { ConsentBanner } from "./components/ConsentBanner";

const Dashboard = lazy(() => import("./components/Dashboard").then(m => ({ default: m.Dashboard })));
const ProfileSetup = lazy(() => import("./components/ProfileSetup").then(m => ({ default: m.ProfileSetup })));
const AdminDashboard = lazy(() => import("./components/AdminDashboard").then(m => ({ default: m.AdminDashboard })));
const SubmitProposalPage = lazy(() => import("./components/SubmitProposalPage").then(m => ({ default: m.SubmitProposalPage })));
const ProjectDetailsPage = lazy(() => import("./components/ProjectDetailsPage").then(m => ({ default: m.ProjectDetailsPage })));
const LandingPage = lazy(() => import("./components/LandingPage").then(m => ({ default: m.LandingPage })));
const ContactPage = lazy(() => import("./components/ContactPage").then(m => ({ default: m.ContactPage })));
const TermsOfServicePage = lazy(() => import("./components/TermsOfService").then(m => ({ default: m.TermsOfService })));
const PrivacyPolicyPage = lazy(() => import("./components/PrivacyPolicy").then(m => ({ default: m.PrivacyPolicy })));
const PublicProfilePage = lazy(() => import("./components/PublicProfilePage").then(m => ({ default: m.PublicProfilePage })));
const ForgotPasswordPage = lazy(() => import("./components/ForgotPassword").then(m => ({ default: m.ForgotPassword })));
const ResetPasswordPage = lazy(() => import("./components/ResetPassword").then(m => ({ default: m.ResetPassword })));
const VerifyEmailPage = lazy(() => import("./components/VerifyEmail").then(m => ({ default: m.VerifyEmail })));
const RefundPolicyPage = lazy(() => import("./components/RefundPolicy").then(m => ({ default: m.RefundPolicy })));
const NotFoundPage = lazy(() => import("./components/NotFound").then(m => ({ default: m.NotFound })));

function BrandedLoader() {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center gap-4 bg-[#F7F5EF] dark:bg-dark-bg">
      <div className="w-10 h-10 bg-ink-900 dark:bg-ink-50 rounded flex items-center justify-center animate-pulse-soft">
        <span className="text-[#F7F5EF] dark:text-ink-900 font-display text-base pt-0.5">CG</span>
      </div>
      <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-ink-500 dark:text-ink-400">Loading</p>
    </div>
  );
}

function PublicContactPage() {
  return (
    <div className="min-h-screen flex flex-col bg-gray-50 dark:bg-dark-bg">
      {/* Header */}
      <header className="bg-[#F7F5EF] dark:bg-dark-bg border-b border-ink-200 dark:border-dark-border py-4">
        <div className="max-w-5xl mx-auto px-5 sm:px-8 flex justify-between items-center">
          <a href="/" className="flex items-center gap-2.5">
            <span className="h-8 w-8 rounded bg-ink-900 dark:bg-ink-50 text-[#F7F5EF] dark:text-ink-900 flex items-center justify-center font-display text-[15px] pt-0.5">CG</span>
            <span className="font-display text-[1.35rem] leading-none text-ink-900 dark:text-white">CollegeGig</span>
          </a>
          <a href="/" className="btn-secondary !py-2 !px-4 !text-[0.8125rem]">
            Back to home
          </a>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-grow py-8">
        <ContactPage />
      </main>

      {/* Footer */}
      <footer className="bg-[#F7F5EF] dark:bg-dark-bg py-5 border-t border-ink-200 dark:border-dark-border text-center text-xs text-ink-500 dark:text-ink-400">
        &copy; {new Date().getFullYear()} CollegeGig. All rights reserved.
      </footer>
    </div>
  );
}

function AuthenticatedApp({ initialTab }: { initialTab?: string }) {
  const profile = useQuery(api.profiles.getCurrentProfile);
  const isAdmin = useQuery(api.profiles.checkIsAdmin);

  // Wait for both queries to settle before deciding which view to render.
  // `undefined` means still loading — show loader to prevent flash of wrong view.
  if (profile === undefined || isAdmin === undefined) {
    return <BrandedLoader />;
  }

  if (isAdmin) {
    return <AdminDashboard profile={profile} />;
  }

  if (!profile) {
    return <ProfileSetup />;
  }

  return <Dashboard profile={profile} initialTab={initialTab} />;
}

export default function App() {
  return (
    <AppErrorBoundary>
      <Router>
        <NetworkBanner />
        <div className="min-h-screen bg-[#F7F5EF] dark:bg-dark-bg transition-colors duration-300">
          <Authenticated>
            <Suspense fallback={<BrandedLoader />}>
              <Routes>
                {/* Signed-in users land on the dashboard, not the marketing page. */}
                <Route path="/" element={<Navigate to="/dashboard" replace />} />
                <Route path="/dashboard" element={<AuthenticatedApp />} />
                <Route path="/projects/:projectId" element={<ProjectDetailsPage />} />
                <Route path="/projects/:projectId/propose" element={<SubmitProposalPage />} />
                <Route path="/contact" element={<AuthenticatedApp initialTab="contact" />} />
                <Route path="/u/:username" element={<PublicProfilePage />} />
                <Route path="/terms" element={<TermsOfServicePage />} />
                <Route path="/privacy" element={<PrivacyPolicyPage />} />
                <Route path="/help" element={<Navigate to="/contact" replace />} />
                <Route path="/forgot-password" element={<ForgotPasswordPage />} />
                <Route path="/reset-password" element={<ResetPasswordPage />} />
                <Route path="/verify-email" element={<VerifyEmailPage />} />
                <Route path="/refunds" element={<RefundPolicyPage />} />
                <Route path="*" element={<NotFoundPage />} />
              </Routes>
            </Suspense>
          </Authenticated>
          <Unauthenticated>
            <Suspense fallback={<BrandedLoader />}>
              <Routes>
                <Route path="/" element={<LandingPage />} />
                {/* Signed-out visitors who land on an authenticated-only URL should get the
                    sign-in page, not the 404 page (e.g. an expired session on /dashboard). */}
                <Route path="/dashboard" element={<Navigate to="/" replace />} />
                <Route path="/u/:username" element={<PublicProfilePage />} />
                <Route path="/contact" element={<PublicContactPage />} />
                <Route path="/terms" element={<TermsOfServicePage />} />
                <Route path="/privacy" element={<PrivacyPolicyPage />} />
                <Route path="/refunds" element={<RefundPolicyPage />} />
                {/* Same alias as the signed-in table: a visitor who types /help
                    should reach support, not the 404 page. */}
                <Route path="/help" element={<Navigate to="/contact" replace />} />
                <Route path="/forgot-password" element={<ForgotPasswordPage />} />
                <Route path="/reset-password" element={<ResetPasswordPage />} />
                <Route path="/verify-email" element={<VerifyEmailPage />} />
                <Route path="*" element={<NotFoundPage />} />
              </Routes>
            </Suspense>
          </Unauthenticated>
          <ConsentBanner />
          <Toaster position="top-right" />
        </div>
      </Router>
    </AppErrorBoundary>
  );
}
