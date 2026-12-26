import { useState, useEffect } from "react";
import { useMutation, useQuery, useAction } from "convex/react";
import { api } from "../../convex/_generated/api";
import { Id } from "../../convex/_generated/dataModel";
import { toast } from "sonner";
import { CheckCircle2, Clock, FileText, Upload, XCircle } from "lucide-react";
import { compressImage } from "@/lib/imageUtils";
import { track } from "../lib/analytics";
import type { AppProfile } from "@/lib/profileTypes";

interface VerificationUploadProps {
  profile: AppProfile;
}

export function VerificationUpload({ profile }: VerificationUploadProps) {
  const [isUploading, setIsUploading] = useState(false);
  const [studentIdFile, setStudentIdFile] = useState<File | null>(null);
  const [govtIdFile, setGovtIdFile] = useState<File | null>(null);
  const [formData, setFormData] = useState({
    collegeEmail: profile.collegeEmail || "",
    collegeName: profile.collegeName || "",
    course: "",
    department: "",
    graduationYear: new Date().getFullYear() + 1,
  });

  const generateUploadUrl = useMutation(api.storage.generateUploadUrl);
  const submitVerification = useMutation(api.profiles.submitForVerification);
  const verificationStatus = useQuery(api.profiles.getVerificationStatus);

  const validateUpload = useMutation(api.storage.validateUpload);

  const handleFileUpload = async (file: File) => {
    if (!file) return null;

    try {
      setIsUploading(true);

      const compressedFile = await compressImage(file, 1600, 1600, 0.8);

      const uploadUrl = await generateUploadUrl();

      const result = await fetch(uploadUrl, {
        method: "POST",
        headers: { "Content-Type": compressedFile.type },
        body: compressedFile,
      });

      if (!result.ok) {
        throw new Error("Upload failed");
      }

      const { storageId } = await result.json();

      // SERVER-SIDE VALIDATION: validate file type and size on the server.
      // If invalid, server deletes the file and throws an error.
      const validatedId = await validateUpload({
        storageId,
        category: "verification_doc",
      });

      return validatedId;
    } catch (error: any) {
      console.error("Upload error:", error);
      toast.error(error.message || "Failed to upload file");
      return null;
    } finally {
      setIsUploading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!studentIdFile || !govtIdFile) {
      toast.error("Please upload both your Student ID and Government ID.");
      return;
    }

    if (!formData.collegeEmail || !formData.collegeName || !formData.course || !formData.department) {
      toast.error("Please fill in all required fields");
      return;
    }

    try {
      setIsUploading(true);

      // Upload the student ID file
      const studentIdStorageId = await handleFileUpload(studentIdFile);
      const govtIdStorageId = await handleFileUpload(govtIdFile);

      if (!studentIdStorageId || !govtIdStorageId) return;

      // Submit verification request
      await submitVerification({
        collegeEmail: formData.collegeEmail,
        collegeName: formData.collegeName,
        course: formData.course,
        department: formData.department,
        graduationYear: formData.graduationYear,
        studentId: studentIdStorageId,
        govtId: govtIdStorageId,
      });

      toast.success("Verification request submitted successfully!");
      track("verification_submitted");
    } catch (error) {
      console.error("Verification submission error:", error);
      toast.error("Failed to submit verification request");
    } finally {
      setIsUploading(false);
    }
  };

  // If already verified
  if (profile.isVerified) {
    return (
      <div className="alert-success gap-3 p-5">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-black/5 dark:border-white/10">
          <CheckCircle2 className="h-4 w-4" />
        </div>
        <div>
          <h3 className="text-[0.9375rem] font-semibold">Verification complete</h3>
          <p className="mt-0.5 text-[0.8125rem] opacity-90">Your student status has been verified. You can now create gigs and start freelancing.</p>
        </div>
      </div>
    );
  }

  // If verification is pending
  if (verificationStatus?.status === "pending") {
    return (
      <div className="alert-warning gap-3 p-5">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-black/5 dark:border-white/10">
          <Clock className="h-4 w-4" />
        </div>
        <div>
          <h3 className="text-[0.9375rem] font-semibold">Verification pending</h3>
          <p className="mt-0.5 text-[0.8125rem] opacity-90">Your verification request is being reviewed. This usually takes 1-2 business days.</p>
          <p className="mt-1 font-mono text-[10px] uppercase tracking-[0.1em] opacity-80">
            Submitted {new Date(verificationStatus._creationTime).toLocaleDateString()}
          </p>
        </div>
      </div>
    );
  }

  // If verification was rejected
  if (verificationStatus?.status === "rejected") {
    return (
      <div className="space-y-4">
        <div className="alert-danger gap-3 p-5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-black/5 dark:border-white/10">
            <XCircle className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-[0.9375rem] font-semibold">Verification rejected</h3>
            <p className="mt-0.5 text-[0.8125rem] opacity-90">Your verification request was not approved.</p>
            {verificationStatus.adminNotes && (
              <p className="mt-1 text-[0.8125rem] opacity-80">
                Reason: {verificationStatus.adminNotes}
              </p>
            )}
          </div>
        </div>
        
        {/* Allow resubmission */}
        <div className="card p-6">
          <h3 className="section-title mb-4">Submit a new verification request</h3>
          <VerificationForm 
            formData={formData}
            setFormData={setFormData}
            onSubmit={handleSubmit}
            isUploading={isUploading}
            studentIdFile={studentIdFile}
            setStudentIdFile={setStudentIdFile}
            govtIdFile={govtIdFile}
            setGovtIdFile={setGovtIdFile}
          />
        </div>
      </div>
    );
  }

  // Show verification form
  return (
    <div className="card p-6">
      <div className="mb-6">
        <h3 className="section-title mb-2">Student verification required</h3>
        <p className="text-[0.875rem] leading-relaxed text-ink-500 dark:text-ink-300">
          To maintain trust and quality on our platform, we need to verify that you're currently enrolled as a college student.
        </p>
      </div>

      <VerificationForm 
        formData={formData}
        setFormData={setFormData}
        onSubmit={handleSubmit}
        isUploading={isUploading}
        studentIdFile={studentIdFile}
        setStudentIdFile={setStudentIdFile}
        govtIdFile={govtIdFile}
        setGovtIdFile={setGovtIdFile}
      />
    </div>
  );
}

interface FileUploaderProps {
  id: string;
  label: string;
  description: string;
  file: File | null;
  onChange: (file: File | null) => void;
}

function FileUploader({ id, label, description, file, onChange }: FileUploaderProps) {
  const [dragActive, setDragActive] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!file) {
      setPreviewUrl(null);
      return;
    }
    if (file.type.startsWith("image/")) {
      const url = URL.createObjectURL(file);
      setPreviewUrl(url);
      return () => URL.revokeObjectURL(url);
    } else {
      setPreviewUrl(null);
    }
  }, [file]);

  const handleDrag = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === "dragenter" || e.type === "dragover") {
      setDragActive(true);
    } else if (e.type === "dragleave") {
      setDragActive(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      onChange(e.dataTransfer.files[0]);
    }
  };

  return (
    <div className="space-y-2">
      <label className="field-label">{label}</label>
      <div
        onDragEnter={handleDrag}
        onDragOver={handleDrag}
        onDragLeave={handleDrag}
        onDrop={handleDrop}
        className={`relative flex cursor-pointer flex-col items-center justify-center rounded-md border border-dashed p-6 text-center transition-colors ${
          dragActive
            ? "border-accent bg-ink-50 dark:bg-dark-surface-2"
            : "border-ink-300 bg-ink-50/60 hover:border-ink-400 dark:border-line-strong dark:bg-dark-surface-2/40"
        }`}
      >
        <input
          type="file"
          id={id}
          required={!file}
          accept="image/*,.pdf"
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
          onChange={(e) => {
            if (e.target.files && e.target.files[0]) {
              onChange(e.target.files[0]);
            }
          }}
        />
        {previewUrl ? (
          <div className="relative z-20 space-y-3">
            <img src={previewUrl} alt="Preview" className="mx-auto max-h-32 rounded border border-ink-200 object-contain dark:border-dark-border" />
            <div className="max-w-[280px] truncate text-[0.8125rem] font-medium text-ink-900 dark:text-ink-100">{file?.name}</div>
            <div className="text-[0.75rem] text-ink-500 dark:text-ink-400">
              {((file?.size || 0) / 1024 / 1024).toFixed(2)} MB · <button type="button" onClick={() => onChange(null)} className="font-medium text-[var(--danger-fg)] underline underline-offset-2">Remove</button>
            </div>
          </div>
        ) : file ? (
          <div className="relative z-20 space-y-2">
            <FileText className="h-7 w-7 text-ink-500 dark:text-ink-400" />
            <div className="max-w-[280px] truncate text-[0.8125rem] font-medium text-ink-900 dark:text-ink-100">{file.name}</div>
            <div className="text-[0.75rem] text-ink-500 dark:text-ink-400">
              {((file.size) / 1024 / 1024).toFixed(2)} MB · <button type="button" onClick={() => onChange(null)} className="font-medium text-[var(--danger-fg)] underline underline-offset-2">Remove</button>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            <Upload className="h-6 w-6 text-ink-500 dark:text-ink-400" />
            <div className="text-[0.8125rem] font-medium text-ink-700 dark:text-ink-200">
              <span className="text-accent dark:text-[var(--color-accent)]">Click to upload</span> or drag and drop
            </div>
            <div className="max-w-sm text-[0.75rem] leading-relaxed text-ink-500 dark:text-ink-400">{description}</div>
          </div>
        )}
      </div>
    </div>
  );
}

interface VerificationFormProps {
  formData: any;
  setFormData: (updater: (prev: any) => any) => void;
  onSubmit: (e: React.FormEvent) => void;
  isUploading: boolean;
  studentIdFile: File | null;
  setStudentIdFile: (file: File | null) => void;
  govtIdFile: File | null;
  setGovtIdFile: (file: File | null) => void;
}

function VerificationForm({
  formData,
  setFormData,
  onSubmit,
  isUploading,
  studentIdFile,
  setStudentIdFile,
  govtIdFile,
  setGovtIdFile,
}: VerificationFormProps) {
  const [step, setStep] = useState<"email" | "otp" | "details">("email");
  const [otp, setOtp] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);

  const sendOtpAction = useAction(api.verification.sendOtpEmail);
  const verifyOtpMutation = useMutation(api.verification.verifyOtp);

  // Track funnel step progression
  useEffect(() => {
    track("verification_step_viewed", { step });
  }, [step]);

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.collegeEmail) {
      toast.error("Please enter your college email first");
      return;
    }

    try {
      setIsSending(true);
      await sendOtpAction({ email: formData.collegeEmail });
      toast.success("OTP sent to your email!");
      setStep("otp");
    } catch (err: any) {
      toast.error(err.message || "Failed to send OTP");
    } finally {
      setIsSending(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!otp) return;

    try {
      setIsVerifying(true);
      const result = await verifyOtpMutation({ email: formData.collegeEmail, otp });
      if (!result.success) {
        toast.error(result.error || "Invalid OTP");
        return;
      }
      toast.success("Email verified successfully!");
      setStep("details");
    } catch (err: any) {
      toast.error(err.message || "Invalid OTP");
    } finally {
      setIsVerifying(false);
    }
  };

  if (step === "email") {
    return (
      <div className="space-y-6">
        <div>
          <label className="field-label mb-1.5">
            College Email *
          </label>
          <input
            type="email"
            required
            value={formData.collegeEmail}
            onChange={(e) => setFormData((prev: any) => ({ ...prev, collegeEmail: e.target.value }))}
            placeholder="your.name@college.edu"
            className="input-field"
          />
          <p className="hint mt-1.5">
            Use your official college email address. Any college domain is accepted.
          </p>
        </div>
        <button
          onClick={handleSendOtp}
          disabled={isSending || !formData.collegeEmail}
          className="btn-primary w-full"
        >
          {isSending ? (
            <>
              <div className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
              <span>Sending OTP…</span>
            </>
          ) : (
            "Send verification OTP"
          )}
        </button>
      </div>
    );
  }

  if (step === "otp") {
    return (
      <div className="space-y-6">
        <div>
          <label className="field-label mb-1.5">
            Enter Verification Code (OTP) *
          </label>
          <p className="mb-2 text-[0.8125rem] text-ink-500 dark:text-ink-400">Sent to {formData.collegeEmail}</p>
          <input
            type="text"
            required
            value={otp}
            onChange={(e) => setOtp(e.target.value)}
            placeholder="123456"
            className="input-field text-center text-lg tracking-widest font-bold"
            maxLength={6}
          />
        </div>
        <div className="flex gap-4">
          <button
            type="button"
            onClick={() => setStep("email")}
            className="btn-secondary w-1/3"
          >
            Back
          </button>
          <button
            onClick={handleVerifyOtp}
            disabled={isVerifying || otp.length < 6}
            className="btn-primary w-2/3"
          >
            {isVerifying ? (
              <>
                <div className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
                <span>Verifying…</span>
              </>
            ) : (
              "Verify email"
            )}
          </button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="space-y-6">
      <div className="alert-success justify-between">
        <div className="flex items-center gap-2.5">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <p className="text-[0.8125rem] font-medium">Email verified: {formData.collegeEmail}</p>
        </div>
        <button type="button" onClick={() => setStep("email")} className="text-[0.75rem] font-semibold underline underline-offset-2">Change</button>
      </div>

      <div>
        <label className="field-label mb-1.5">
          College Name *
        </label>
        <input
          type="text"
          required
          value={formData.collegeName}
          onChange={(e) => setFormData(prev => ({ ...prev, collegeName: e.target.value }))}
          placeholder="e.g., Stanford University"
          className="input-field"
        />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div>
          <label className="field-label mb-1.5">
            Current Course *
          </label>
          <input
            type="text"
            required
            value={formData.course}
            onChange={(e) => setFormData(prev => ({ ...prev, course: e.target.value }))}
            placeholder="e.g., B.Tech in Computer Science"
            className="input-field"
          />
        </div>
        <div>
          <label className="field-label mb-1.5">
            Department *
          </label>
          <input
            type="text"
            required
            value={formData.department}
            onChange={(e) => setFormData(prev => ({ ...prev, department: e.target.value }))}
            placeholder="e.g., Computer Engineering"
            className="input-field"
          />
        </div>
      </div>

      <div>
        <label className="field-label mb-1.5">
          Expected Graduation Year *
        </label>
        <input
          type="number"
          required
          value={formData.graduationYear}
          onChange={(e) => setFormData(prev => ({ ...prev, graduationYear: parseInt(e.target.value) }))}
          min={new Date().getFullYear()}
          max={new Date().getFullYear() + 10}
          className="input-field"
        />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <FileUploader
          id="studentId"
          label="Student ID Card *"
          description="Upload a clear photo of your student ID card (JPG, PNG, PDF). Max 10MB."
          file={studentIdFile}
          onChange={setStudentIdFile}
        />
        <FileUploader
          id="govtId"
          label="Government ID *"
          description="Aadhaar, Driver's License, Passport, or PAN Card. Max 10MB."
          file={govtIdFile}
          onChange={setGovtIdFile}
        />
      </div>

      <div className="rounded-md border border-ink-200 bg-ink-50 p-4 dark:border-dark-border dark:bg-dark-surface-2">
        <h4 className="mb-2 text-[0.8125rem] font-semibold text-ink-900 dark:text-ink-100">What we verify</h4>
        <ul className="space-y-1.5 text-[0.8125rem] text-ink-600 dark:text-ink-300">
          <li>• Your college email matches your institution</li>
          <li>• Your student ID shows current enrollment</li>
          <li>• Your name matches across documents</li>
          <li>• Your institution is an accredited college/university</li>
        </ul>
      </div>

      <button
        type="submit"
        disabled={isUploading}
        className="btn-primary w-full"
      >
        {isUploading ? (
          <>
            <div className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
            <span>Uploading & submitting…</span>
          </>
        ) : (
          "Submit verification request"
        )}
      </button>
    </form>
  );
}
