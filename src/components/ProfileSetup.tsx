import { useState } from "react";
import { useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import { toast } from "sonner";
import { SignOutButton } from "../SignOutButton";
import { GraduationCap, Briefcase, ArrowLeft, ArrowRight } from "lucide-react";

export function ProfileSetup() {
  const [step, setStep] = useState(1);
  const [userType, setUserType] = useState<"freelancer" | "client" | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formData, setFormData] = useState({
    firstName: "",
    lastName: "",
    bio: "",
    collegeName: "",
    collegeEmail: "",
    graduationYear: new Date().getFullYear(),
    skills: [] as string[],
    company: "",
    identity: "",
    hiringPreferences: [] as string[],
    preferredCommunication: "",
    website: "",
    linkedin: "",
    industry: "",
    teamSize: "",
  });

  const createProfile = useMutation(api.profiles.createProfile);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    
    if (!userType) {
      toast.error("Please select your user type");
      return;
    }

    try {
      setIsSubmitting(true);
      await createProfile({
        userType,
        firstName: formData.firstName,
        lastName: formData.lastName,
        bio: formData.bio || undefined, // Bio is optional
        skills: userType === "freelancer" && formData.skills.length > 0 ? formData.skills : undefined,
        company: userType === "client" ? formData.company || undefined : undefined,
        identity: userType === "client" ? formData.identity || undefined : undefined,
        hiringPreferences: userType === "client" && formData.hiringPreferences.length > 0 ? formData.hiringPreferences : undefined,
        preferredCommunication: userType === "client" ? formData.preferredCommunication || undefined : undefined,
        website: userType === "client" ? formData.website || undefined : undefined,
        linkedin: userType === "client" ? formData.linkedin || undefined : undefined,
        industry: userType === "client" ? formData.industry || undefined : undefined,
        teamSize: userType === "client" ? formData.teamSize || undefined : undefined,
      });

      toast.success("Profile created successfully!");
    } catch (error) {
      toast.error("Failed to create profile");
      console.error(error);
    } finally {
      setIsSubmitting(false);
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

  return (
    <div className="min-h-screen bg-[#F7F5EF] dark:bg-dark-bg md:flex transition-colors">
      <div className="hidden md:flex md:w-1/2 min-h-screen bg-ink-900 flex-col items-center justify-center p-12 relative overflow-hidden">
        <div className="absolute inset-0 grain opacity-40" />
        <div className="relative z-10 text-center">
          <div className="mx-auto mb-6 flex h-14 w-14 items-center justify-center rounded-md border border-white/15 bg-white/5">
            <span className="font-display text-lg text-white">CG</span>
          </div>
          <h2 className="mb-4 font-display text-[2rem] leading-tight text-white">India's student freelancing platform</h2>
          <div className="mt-8 space-y-4 text-left">
            {[
              "Get verified as a college student",
              "Earn ₹500–₹50,000 per project",
              "Build your portfolio while studying",
            ].map((point) => (
              <div key={point} className="flex items-center gap-3 text-white">
                <svg className="w-5 h-5 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                </svg>
                <span>{point}</span>
              </div>
            ))}
          </div>
        </div>
        <p className="absolute bottom-12 z-10 text-[0.75rem] text-ink-500 dark:text-ink-400">Escrow-protected payments · Verified college students</p>
      </div>

      <div className="w-full md:w-1/2 min-h-screen bg-[#F7F5EF] dark:bg-dark-bg flex items-center justify-center p-4 md:p-8">
        <div className="w-full max-w-md">
          <div className="card p-6 md:p-8 relative">
            <div className="flex items-center gap-3 mb-8 justify-center">
              <div className="flex items-center gap-2">
                <div className={`flex h-7 w-7 items-center justify-center rounded-full text-[0.75rem] font-semibold transition-colors ${step >= 1 ? "bg-ink-900 text-[#F7F5EF] dark:bg-ink-50 dark:text-ink-900" : "border border-ink-200 bg-ink-100 text-ink-500 dark:border-dark-border dark:bg-dark-surface-2 dark:text-ink-400"}`}>1</div>
                <div className={`h-0.5 w-10 rounded-full transition-colors ${step >= 2 ? "bg-ink-900 dark:bg-ink-100" : "bg-ink-200 dark:bg-dark-border"}`}></div>
                <div className={`flex h-7 w-7 items-center justify-center rounded-full text-[0.75rem] font-semibold transition-colors ${step === 2 ? "bg-ink-900 text-[#F7F5EF] dark:bg-ink-50 dark:text-ink-900" : "border border-ink-200 bg-ink-100 text-ink-500 dark:border-dark-border dark:bg-dark-surface-2 dark:text-ink-400"}`}>2</div>
              </div>
            </div>

            <div className="text-center mb-8">
              <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-md bg-ink-900 md:hidden dark:bg-ink-50">
                <span className="font-display text-lg text-white">CG</span>
              </div>
              
              <h1 className="font-display text-[2rem] leading-[1.08] text-ink-900 dark:text-ink-50">Welcome to CollegeGig</h1>
              <p className="page-subtitle mt-2">Let's set up your profile</p>
            </div>

            {step === 1 && (
              <div className="space-y-6 animate-fade-in">
                <h2 className="section-title text-center">Select your account type</h2>
                
                <div className="space-y-4">
                  <button
                    type="button"
                    onClick={() => setUserType("freelancer")}
                    className={`group relative w-full overflow-hidden rounded-md border p-4 text-left transition-colors ${
                      userType === "freelancer"
                        ? "border-ink-900 bg-ink-50 dark:border-ink-100 dark:bg-dark-surface-2"
                        : "border-ink-200 hover:border-ink-300 hover:bg-ink-50/60 dark:border-dark-border dark:hover:border-line-strong dark:hover:bg-dark-surface-2/60"
                    }`}
                  >
                    <div className="flex items-start space-x-4">
                      <div className="w-12 h-12 bg-ink-800 rounded flex items-center justify-center shadow-sm flex-shrink-0">
                        <svg className="w-6 h-6 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 14l9-5-9-5-9 5 9 5z" />
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 14l6.16-3.422a12.083 12.083 0 01.665 6.479A11.952 11.952 0 0012 20.055a11.952 11.952 0 00-6.824-2.998 12.078 12.078 0 01.665-6.479L12 14z" />
                        </svg>
                      </div>
                      <div className="flex-1 min-w-0">
                        <h3 className="text-[0.9375rem] font-semibold text-ink-900 dark:text-ink-50">Offer my services</h3>
                        <p className="mt-1 text-[0.8125rem] leading-relaxed text-ink-500 dark:text-ink-400">I am a college student looking to find gig work and build my portfolio.</p>
                        <span className="chip chip-success mt-3">
                          ✓ Most popular
                        </span>
                      </div>
                      {userType === "freelancer" && (
                        <div className="flex h-5 w-5 items-center justify-center rounded-full bg-ink-900 text-xs font-bold text-[#F7F5EF] dark:bg-ink-50 dark:text-ink-900">✓</div>
                      )}
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setUserType("client")}
                    className={`group relative w-full overflow-hidden rounded-md border p-4 text-left transition-colors ${
                      userType === "client"
                        ? "border-ink-900 bg-ink-50 dark:border-ink-100 dark:bg-dark-surface-2"
                        : "border-ink-200 hover:border-ink-300 hover:bg-ink-50/60 dark:border-dark-border dark:hover:border-line-strong dark:hover:bg-dark-surface-2/60"
                    }`}
                  >
                    <div className="flex items-start space-x-4">
                      <div className="w-12 h-12 bg-accent rounded flex items-center justify-center shadow-sm flex-shrink-0">
                        <svg className="w-6 h-6 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            strokeWidth={2}
                            d="M21 13.255A23.931 23.931 0 0112 15c-3.183 0-6.22-.62-9-1.745M16 6V4a2 2 0 00-2-2h-4a2 2 0 00-2 2v2m4 6h.01M5 20h14a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z"
                          />
                        </svg>
                      </div>
                      <div className="flex-1 min-w-0">
                        <h3 className="text-[0.9375rem] font-semibold text-ink-900 dark:text-ink-50">Hire students</h3>
                        <p className="mt-1 text-[0.8125rem] leading-relaxed text-ink-500 dark:text-ink-400">I want to hire talented, verified university students for freelance tasks.</p>
                      </div>
                      {userType === "client" && (
                        <div className="flex h-5 w-5 items-center justify-center rounded-full bg-ink-900 text-xs font-bold text-[#F7F5EF] dark:bg-ink-50 dark:text-ink-900">✓</div>
                      )}
                    </div>
                  </button>
                </div>

                <button
                  type="button"
                  disabled={!userType}
                  onClick={() => setStep(2)}
                  className="btn-primary mt-6 w-full"
                >
                  Continue to Details
                </button>
              </div>
            )}

            {step === 2 && (
              <form onSubmit={handleSubmit} className="space-y-6 animate-fade-in-right">
                <div>
                  <div className="flex items-center mb-6">
                    <button
                      type="button"
                      onClick={() => setStep(1)}
                      className="btn-icon btn-icon-sm -ml-1.5"
                      aria-label="Go back"
                    >
                      <ArrowLeft className="w-5 h-5" />
                    </button>
                    <h2 className="section-title mr-6 flex-1 text-center">
                      {userType === "freelancer" ? "Student Profile" : "Client Profile"}
                    </h2>
                  </div>

                  {userType === "freelancer" ? (
                    <div className="chip mb-6">
                      <GraduationCap className="w-4 h-4" /> Setting up as Student Freelancer
                    </div>
                  ) : (
                    <div className="chip mb-6">
                      <Briefcase className="w-4 h-4" /> Setting up as Client
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="field-label mb-1.5">
                      First Name *
                    </label>
                    <input
                      type="text"
                      required
                      value={formData.firstName}
                      onChange={(e) => setFormData(prev => ({ ...prev, firstName: e.target.value }))}
                      className="input-field"
                    />
                  </div>
                  <div>
                    <label className="field-label mb-1.5">
                      Last Name *
                    </label>
                    <input
                      type="text"
                      required
                      value={formData.lastName}
                      onChange={(e) => setFormData(prev => ({ ...prev, lastName: e.target.value }))}
                      className="input-field"
                    />
                  </div>
                </div>

                <div>
                  <label className="field-label mb-1.5">
                    Bio
                  </label>
                  <textarea
                    value={formData.bio}
                    onChange={(e) => setFormData(prev => ({ ...prev, bio: e.target.value }))}
                    rows={3}
                    className="input-field min-h-[100px] resize-y"
                    placeholder={userType === "freelancer" ? "Tell clients about yourself and your skills..." : "e.g., Building SaaS products and hiring student developers for frontend work."}
                  />
                </div>

                {userType === "client" && (
                  <>
                    <div>
                      <label className="field-label mb-1.5">
                        I am a... (Identity) *
                      </label>
                      <select
                        required
                        value={formData.identity}
                        onChange={(e) => setFormData(prev => ({ ...prev, identity: e.target.value }))}
                        className="input-field"
                      >
                        <option value="">Select identity</option>
                        <option value="Startup Founder">Startup Founder</option>
                        <option value="Student Founder">Student Founder</option>
                        <option value="Small Business">Small Business</option>
                        <option value="Agency">Agency</option>
                        <option value="Individual">Individual</option>
                        <option value="Creator">Creator</option>
                      </select>
                    </div>
                    
                    <div>
                      <label className="field-label mb-1.5">
                        Company / Brand Name <span className="font-normal text-ink-500 dark:text-ink-400">(Optional)</span>
                      </label>
                      <input
                        type="text"
                        value={formData.company}
                        onChange={(e) => setFormData(prev => ({ ...prev, company: e.target.value }))}
                        className="input-field"
                        placeholder="e.g., PixelForge Labs"
                      />
                    </div>
                  </>
                )}

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="btn-primary mt-8 w-full"
                >
                  {isSubmitting ? (
                    <>
                      <div className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
                      <span>Creating profile…</span>
                    </>
                  ) : (
                    <>
                      <span>Create My Profile</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>

              </form>
            )}
          </div>

          <p className="mt-4 text-center text-[0.8125rem] text-ink-500 dark:text-ink-400">
            Wrong account?
            <span className="inline-block ml-1">
              <SignOutButton />
            </span>
          </p>
        </div>
      </div>
    </div>
  );
}
