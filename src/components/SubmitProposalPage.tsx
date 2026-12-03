import { useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { useParams, useNavigate } from "react-router-dom";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { Id } from "../../convex/_generated/dataModel";
import { useState, useEffect } from "react";
import { ArrowLeft, CheckCircle2, Info } from "lucide-react";
import { analyticsEvents, trackWhenSucceeded } from "../lib/analyticsEvents";

interface ProposalFormData {
  coverLetter: string;
  proposedPrice: number;
  deliveryTime: number;
}

export function SubmitProposalPage() {
  const { projectId } = useParams<{ projectId: Id<"projectRequests"> }>();
  const navigate = useNavigate();
  const [submittedProposalId, setSubmittedProposalId] = useState<Id<"proposals"> | null>(null);
  const project = useQuery(api.projectRequests.getProjectRequestById, {
    projectId: projectId!,
  });
  
  const profile = useQuery(api.profiles.getCurrentProfile);

  useEffect(() => {
    if (profile && profile.userType === "freelancer" && !profile.isVerified) {
      toast.error("You must verify your account before submitting proposals.");
      navigate("/dashboard", { state: { activeTab: "verification" } });
    }
    if (profile && profile.userType === "client") {
      toast.error("Only freelancers can submit proposals.");
      navigate("/dashboard");
    }
  }, [profile, navigate]);

  const createProposal = useMutation(api.projectRequests.createProposal);
  const {
    register,
    handleSubmit,
    control,
    formState: { errors, isSubmitting },
  } = useForm<ProposalFormData>();

  const proposedPrice = useWatch({ control, name: "proposedPrice" }) || 0;
  const platformFee = Math.round(proposedPrice * 0.10);
  const payout = proposedPrice - platformFee;

  const onSubmit = async (data: ProposalFormData) => {
    try {
      const newProposalId = await trackWhenSucceeded(
        createProposal({
          projectId: projectId!,
          ...data,
        }),
        analyticsEvents.proposalSent(projectId!)
      );
      toast.success("Proposal submitted successfully!");
      setSubmittedProposalId(newProposalId);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to submit proposal.";
      toast.error(message);
      console.error(error);
    }
  };

  if (project === undefined) {
    return (
      <div className="flex justify-center items-center h-screen">
        <div className="text-lg font-semibold text-gray-600 dark:text-ink-400">Loading project details...</div>
      </div>
    );
  }

  if (project === null) {
    return <div className="text-center p-8">Project not found.</div>;
  }

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-dark-bg flex flex-col transition-colors">
      {/* Header with Back Button */}
      <header className="bg-white/80 dark:bg-dark-surface/80 backdrop-blur-xl shadow-sm border-b border-gray-100 dark:border-dark-border sticky top-0 z-10 px-4 py-4 flex items-center">
        <button
          onClick={() => navigate(-1)}
          className="flex items-center gap-1.5 text-gray-600 dark:text-ink-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
        >
          <ArrowLeft className="w-5 h-5" />
          <span className="font-semibold text-sm uppercase tracking-wider">Back</span>
        </button>
      </header>

      <div className="max-w-3xl mx-auto p-4 sm:p-6 lg:p-8 w-full animate-fade-in-up">
        <div className="card p-6 md:p-10 relative overflow-hidden">
          <h1 className="page-title">Submit a proposal</h1>
          <p className="page-subtitle mt-2">For project: <span className="font-medium text-ink-900 dark:text-ink-100">{project.title}</span></p>

          {submittedProposalId ? (
            <div className="mt-10 text-center animate-scale-in">
              <div className="mx-auto mb-6 flex h-16 w-16 items-center justify-center rounded-full border border-[var(--success-bd)] bg-[var(--success-bg)]">
                <CheckCircle2 className="h-7 w-7 text-[var(--success-fg)]" />
              </div>
              <h2 className="font-display text-[1.75rem] leading-tight text-ink-900 dark:text-ink-50 mb-2">Proposal submitted</h2>
              <p className="mx-auto max-w-sm text-[0.875rem] leading-relaxed text-ink-500 dark:text-ink-300">The client has been notified. You can track your proposals on your dashboard.</p>
              <button
                onClick={() => navigate(`/dashboard`)}
                className="btn-primary mt-8"
              >
                Go to Dashboard
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit(onSubmit)} className="mt-8 space-y-6">
              <div>
                <label htmlFor="coverLetter" className="block text-sm font-semibold text-gray-700 dark:text-gray-300 mb-2">Cover Letter</label>
                <textarea
                  id="coverLetter"
                  {...register("coverLetter", { 
                    required: "Cover letter is required.",
                    minLength: {
                      value: 50,
                      message: "Cover letter must be at least 50 characters."
                    },
                    maxLength: {
                      value: 3000,
                      message: "Cover letter must be less than 3000 characters."
                    }
                  })}
                  rows={6}
                  className="input-field min-h-[150px] resize-y"
                  placeholder="Introduce yourself and explain why you're a great fit for this project..."
                />
                {errors.coverLetter && <p className="hint mt-1 text-[var(--danger-fg)]">{errors.coverLetter.message}</p>}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div>
                  <label htmlFor="proposedPrice" className="field-label mb-1.5">Your Price (₹)</label>
                  <input
                    type="number"
                    id="proposedPrice"
                    {...register("proposedPrice", { 
                      required: "Price is required.", 
                      valueAsNumber: true,
                      min: {
                        value: 50,
                        message: "Minimum proposal price is ₹50."
                      }
                    })}
                    className="input-field"
                    placeholder="e.g., 500"
                  />
                  {errors.proposedPrice && <p className="hint mt-1 text-[var(--danger-fg)]">{errors.proposedPrice.message}</p>}
                  
                  {proposedPrice > 0 && (
                    <div className="mt-4 animate-fade-in rounded-md border border-ink-200 bg-ink-50 p-4 text-[0.8125rem] dark:border-dark-border dark:bg-dark-surface-2">
                      <div className="mb-2 flex justify-between font-medium text-ink-600 dark:text-ink-300">
                        <span>Project Amount:</span>
                        <span className="font-mono">₹{proposedPrice}</span>
                      </div>
                      <div className="mb-3 flex justify-between font-medium text-ink-600 dark:text-ink-300">
                        <span>Platform Fee (10%):</span>
                        <span className="font-mono text-[var(--danger-fg)]">-₹{platformFee}</span>
                      </div>
                      <div className="mt-1 flex justify-between border-t border-ink-200 pt-3 text-[0.9375rem] font-semibold text-ink-900 dark:border-dark-border dark:text-ink-50">
                        <span>You'll Receive:</span>
                        <span className="font-mono text-[var(--success-fg)]">₹{payout}</span>
                      </div>
                      <p className="mt-4 flex items-start gap-1.5 rounded border border-ink-200 bg-[var(--color-surface)] p-2.5 text-[0.6875rem] leading-relaxed text-ink-500 dark:border-dark-border dark:text-ink-400">
                        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" /> Platform fee helps us maintain secure payments and student support.
                      </p>
                    </div>
                  )}
                </div>
                <div>
                  <label htmlFor="deliveryTime" className="field-label mb-1.5">Estimated Delivery (in days)</label>
                  <input
                    type="number"
                    id="deliveryTime"
                    {...register("deliveryTime", { 
                      required: "Delivery time is required.", 
                      valueAsNumber: true,
                      min: {
                        value: 1,
                        message: "Delivery time must be at least 1 day."
                      },
                      max: {
                        value: 365,
                        message: "Delivery time must be under 365 days."
                      }
                    })}
                    className="input-field"
                    placeholder="e.g., 7"
                  />
                  {errors.deliveryTime && <p className="hint mt-1 text-[var(--danger-fg)]">{errors.deliveryTime.message}</p>}
                </div>
              </div>

              <div className="pt-4 border-t border-gray-100 dark:border-dark-border mt-8 flex justify-end">
                <button type="submit" disabled={isSubmitting} className="btn-primary w-full md:w-auto min-w-[200px] !py-3.5">
                  {isSubmitting ? (
                    <div className="flex items-center justify-center gap-2">
                      <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                      <span>Submitting...</span>
                    </div>
                  ) : "Submit Proposal"}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}