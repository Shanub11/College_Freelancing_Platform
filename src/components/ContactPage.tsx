import { useState, useEffect } from "react";
import { useLocation } from "react-router-dom";
import { useQuery, useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import {
  Mail,
  Phone,
  Clock,
  MapPin,
  MessageSquare,
  ChevronDown,
  Send,
  Loader2,
  CheckCircle,
  AlertCircle,
} from "lucide-react";

// lucide-react v1.17+ does not ship brand icons; use generic alternatives
import { Globe, ExternalLink, Share2 } from "lucide-react";

interface FormErrors {
  name?: string;
  email?: string;
  subject?: string;
  message?: string;
}

export function ContactPage() {
  const user = useQuery(api.auth.loggedInUser);
  const submitContactForm = useMutation(api.contact.submitContactForm);
  // Support links from an order pass the order/project id through router state.
  const location = useLocation();
  const linkedProjectId = (location.state as { projectId?: string } | null)?.projectId || "";
  const linkedOrderId = (location.state as { orderId?: string } | null)?.orderId || "";

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [projectId, setProjectId] = useState(linkedProjectId);

  const [errors, setErrors] = useState<FormErrors>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSubmitted, setIsSubmitted] = useState(false);
  const [submitError, setSubmitError] = useState("");

  const [openFaq, setOpenFaq] = useState<number | null>(null);

  // Pre-fill from logged-in user
  useEffect(() => {
    if (user) {
      if (user.name && !name) setName(user.name);
      if (user.email && !email) setEmail(user.email);
    }
  }, [user]);

  const validateForm = (): boolean => {
    const newErrors: FormErrors = {};
    if (!name.trim()) newErrors.name = "Full name is required.";

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!email.trim()) {
      newErrors.email = "Email address is required.";
    } else if (!emailRegex.test(email.trim())) {
      newErrors.email = "Please enter a valid email address.";
    }

    if (!subject) newErrors.subject = "Please select a subject.";

    if (!message.trim()) {
      newErrors.message = "Message is required.";
    } else if (message.trim().length < 20) {
      newErrors.message = "Message must be at least 20 characters.";
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = async () => {
    if (!validateForm()) return;
    setIsSubmitting(true);
    setSubmitError("");
    try {
      await submitContactForm({
        name: name.trim(),
        email: email.trim(),
        subject,
        message: message.trim(),
        projectId: projectId.trim() || undefined,
        orderId: linkedOrderId || undefined,
        source: user ? "dashboard" : "landing",
      });
      setIsSubmitted(true);
    } catch {
      setSubmitError(
        "Something went wrong. Please try again or email us directly at support@collegegig.in"
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleReset = () => {
    setName(user?.name || "");
    setEmail(user?.email || "");
    setSubject("");
    setMessage("");
    setProjectId("");
    setErrors({});
    setSubmitError("");
    setIsSubmitted(false);
  };

  const faqItems = [
    {
      question: "How do I withdraw my earnings?",
      answer:
        "Earnings can be withdrawn to your bank account via NEFT/IMPS. Withdrawals process within 2–3 business days. Minimum withdrawal is ₹500.",
    },
    {
      question: "What payment methods are accepted?",
      answer:
        "CollegeGig supports UPI, credit/debit cards, and netbanking via Razorpay. All transactions are secured and encrypted.",
    },
    {
      question: "How do I raise a dispute?",
      answer:
        "Go to the project page and click 'Raise Dispute'. Our team reviews all disputes within 3 business days.",
    },
    {
      question: "Is my data safe on CollegeGig?",
      answer:
        "Yes. We use industry-standard encryption and all payments are processed securely through Razorpay.",
    },
    {
      question: "Can clients join if they're not students?",
      answer:
        "Yes — anyone can join as a client. Freelancers must be currently enrolled students at an Indian college or university.",
    },
  ];

  return (
    <div className="max-w-5xl mx-auto py-8 px-4 sm:px-6 lg:px-8 space-y-6">
      {/* Page Header */}
      <div className="mb-6">
        <h1 className="page-title">
          Contact Us
        </h1>
        <p className="page-subtitle mt-1">
          We're here to help. Reach out and we'll get back to you within 1
          business day.
        </p>
      </div>

      {/* Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
        {/* Left — Form */}
        <div className="lg:col-span-3">
          <div className="card p-6">
            <h2 className="section-title mb-5">
              Send us a message
            </h2>

            {isSubmitted ? (
              <div className="space-y-6 py-8">
                <div className="alert-success">
                  <CheckCircle className="h-4 w-4 shrink-0" />
                  <p>
                    We've received your message! You'll hear back within 1
                    business day (Mon–Sat, IST).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleReset}
                  className="btn-secondary btn-sm"
                >
                  Send another message
                </button>
              </div>
            ) : (
              <div className="space-y-5">
                {/* Name */}
                <div className="space-y-1">
                  <label
                    htmlFor="contact-name"
                    className="field-label"
                  >
                    Full Name
                  </label>
                  <input
                    id="contact-name"
                    type="text"
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      if (errors.name) setErrors({ ...errors, name: undefined });
                    }}
                    placeholder="Enter your full name"
                    className="input-field"
                  />
                  {errors.name && (
                    <p
                      className="hint mt-1 text-[var(--danger-fg)]"
                      role="alert"
                    >
                      {errors.name}
                    </p>
                  )}
                </div>

                {/* Email */}
                <div className="space-y-1">
                  <label
                    htmlFor="contact-email"
                    className="field-label"
                  >
                    Email Address
                  </label>
                  <input
                    id="contact-email"
                    type="email"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (errors.email)
                        setErrors({ ...errors, email: undefined });
                    }}
                    placeholder="you@example.com"
                    className="input-field"
                  />
                  {errors.email && (
                    <p
                      className="hint mt-1 text-[var(--danger-fg)]"
                      role="alert"
                    >
                      {errors.email}
                    </p>
                  )}
                </div>

                {/* Subject */}
                <div className="space-y-1">
                  <label
                    htmlFor="contact-subject"
                    className="field-label"
                  >
                    Subject
                  </label>
                  <select
                    id="contact-subject"
                    value={subject}
                    onChange={(e) => {
                      setSubject(e.target.value);
                      if (errors.subject)
                        setErrors({ ...errors, subject: undefined });
                    }}
                    className="input-field"
                  >
                    <option value="" disabled>
                      Select a topic...
                    </option>
                    <option value="General Inquiry">General Inquiry</option>
                    <option value="Payment & Billing">Payment & Billing</option>
                    <option value="Project Dispute">Project Dispute</option>
                    <option value="Account Issue">Account Issue</option>
                    <option value="Bug Report">Bug Report</option>
                    <option value="Feature Request">Feature Request</option>
                    <option value="Partnership">Partnership</option>
                    <option value="Other">Other</option>
                  </select>
                  {errors.subject && (
                    <p
                      className="hint mt-1 text-[var(--danger-fg)]"
                      role="alert"
                    >
                      {errors.subject}
                    </p>
                  )}
                </div>

                {/* Message */}
                <div className="space-y-1">
                  <label
                    htmlFor="contact-message"
                    className="field-label"
                  >
                    Message
                  </label>
                  <textarea
                    id="contact-message"
                    rows={5}
                    value={message}
                    onChange={(e) => {
                      setMessage(e.target.value);
                      if (errors.message)
                        setErrors({ ...errors, message: undefined });
                    }}
                    placeholder="Describe your issue or question in detail..."
                    className="input-field resize-y"
                  />
                  {errors.message && (
                    <p
                      className="hint mt-1 text-[var(--danger-fg)]"
                      role="alert"
                    >
                      {errors.message}
                    </p>
                  )}
                </div>

                {/* Project ID */}
                <div className="space-y-1">
                  <label
                    htmlFor="contact-projectId"
                    className="field-label"
                  >
                    Project / Order ID{" "}
                    <span className="font-normal text-ink-500 dark:text-ink-400">
                      (optional)
                    </span>
                  </label>
                  <input
                    id="contact-projectId"
                    type="text"
                    value={projectId}
                    onChange={(e) => setProjectId(e.target.value)}
                    placeholder="e.g. PRJ-2024-XXXXX"
                    className="input-field"
                  />
                  {linkedOrderId && (
                    <p className="hint mt-1">
                      Linked to order <span className="font-mono">{linkedOrderId}</span>
                    </p>
                  )}
                </div>

                {/* Payment note */}
                <div className="alert-neutral text-[0.75rem]">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <p>
                    For payment queries, please include your Transaction or
                    Project ID for faster resolution.
                  </p>
                </div>

                {/* Error */}
                {submitError && (
                  <div
                    className="alert-danger"
                    role="alert"
                  >
                    <AlertCircle className="w-4 h-4 flex-shrink-0" />
                    {submitError}
                  </div>
                )}

                {/* Submit */}
                <button
                  type="button"
                  onClick={handleSubmit}
                  disabled={isSubmitting}
                  className="btn-primary w-full disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Sending...
                    </>
                  ) : (
                    <>
                      Send Message
                      <Send className="w-4 h-4" />
                    </>
                  )}
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Right Column */}
        <div className="lg:col-span-2 space-y-6">
          {/* Contact Info */}
          <div className="card p-6">
            <h2 className="section-title mb-4">
              Get in touch
            </h2>
            <div className="space-y-3">
              {/* Mail */}
              <div className="flex items-center gap-3 rounded-md border border-ink-200 bg-ink-50 p-3.5 dark:border-dark-border dark:bg-dark-surface-2">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded border border-ink-200 bg-[var(--color-surface)] dark:border-dark-border">
                  <Mail className="h-4 w-4 text-ink-500 dark:text-ink-300" />
                </div>
                <div>
                  <p className="font-mono text-[10px] uppercase tracking-[0.1em] text-ink-500 dark:text-ink-400">
                    Email
                  </p>
                  <a
                    href="mailto:support@collegegig.in"
                    className="text-[0.8125rem] font-medium text-ink-900 hover:underline dark:text-ink-100"
                  >
                    support@collegegig.in
                  </a>
                </div>
              </div>

              {/* Phone */}
              <div className="flex items-center gap-3 rounded-md border border-ink-200 bg-ink-50 p-3.5 dark:border-dark-border dark:bg-dark-surface-2">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded border border-ink-200 bg-[var(--color-surface)] dark:border-dark-border">
                  <Phone className="h-4 w-4 text-ink-500 dark:text-ink-300" />
                </div>
                <div>
                  <p className="font-mono text-[10px] uppercase tracking-[0.1em] text-ink-500 dark:text-ink-400">
                    Phone
                  </p>
                  <a
                    href="tel:+919876543210"
                    className="text-[0.8125rem] font-medium text-ink-900 hover:underline dark:text-ink-100"
                  >
                    +91 98765 43210
                  </a>
                </div>
              </div>

              {/* Hours */}
              <div className="flex items-center gap-3 rounded-md border border-ink-200 bg-ink-50 p-3.5 dark:border-dark-border dark:bg-dark-surface-2">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded border border-ink-200 bg-[var(--color-surface)] dark:border-dark-border">
                  <Clock className="h-4 w-4 text-ink-500 dark:text-ink-300" />
                </div>
                <div>
                  <p className="font-mono text-[10px] uppercase tracking-[0.1em] text-ink-500 dark:text-ink-400">
                    Support Hours
                  </p>
                  <p className="mt-0.5 text-[0.8125rem] font-medium text-ink-900 dark:text-ink-100">
                    Mon–Sat, 9 AM – 6 PM IST
                  </p>
                </div>
              </div>

              {/* Location */}
              <div className="flex items-center gap-3 rounded-md border border-ink-200 bg-ink-50 p-3.5 dark:border-dark-border dark:bg-dark-surface-2">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded border border-ink-200 bg-[var(--color-surface)] dark:border-dark-border">
                  <MapPin className="h-4 w-4 text-ink-500 dark:text-ink-300" />
                </div>
                <div>
                  <p className="font-mono text-[10px] uppercase tracking-[0.1em] text-ink-500 dark:text-ink-400">
                    Based in
                  </p>
                  <p className="mt-0.5 text-[0.8125rem] font-medium text-ink-900 dark:text-ink-100">
                    Ahmedabad, Gujarat, India
                  </p>
                </div>
              </div>

              {/* Response Time */}
              <div className="flex items-center gap-3 rounded-md border border-ink-200 bg-ink-50 p-3.5 dark:border-dark-border dark:bg-dark-surface-2">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded border border-ink-200 bg-[var(--color-surface)] dark:border-dark-border">
                  <MessageSquare className="h-4 w-4 text-ink-500 dark:text-ink-300" />
                </div>
                <div>
                  <p className="font-mono text-[10px] uppercase tracking-[0.1em] text-ink-500 dark:text-ink-400">
                    Response Time
                  </p>
                  <p className="mt-0.5 text-[0.8125rem] font-medium text-ink-900 dark:text-ink-100">
                    Within 1 business day
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* FAQ */}
          <div className="card p-6">
            <h2 className="section-title mb-4">
              Quick answers
            </h2>
            <div className="divide-y divide-ink-200 dark:divide-dark-border">
              {faqItems.map((faq, idx) => {
                const isOpen = openFaq === idx;
                return (
                  <div key={idx}>
                    <button
                      type="button"
                      onClick={() => setOpenFaq(isOpen ? null : idx)}
                      aria-expanded={isOpen}
                      className="flex w-full items-center justify-between py-3 text-left text-[0.875rem] font-medium text-ink-900 transition-colors hover:text-ink-600 dark:text-ink-100 dark:hover:text-ink-300"
                    >
                      <span className="pr-4">{faq.question}</span>
                      <ChevronDown
                        className={`h-4 w-4 shrink-0 text-ink-500 transition-transform duration-200 dark:text-ink-400 ${
                          isOpen ? "rotate-180" : ""
                        }`}
                      />
                    </button>
                    {isOpen && (
                      <p className="pb-3 text-[0.875rem] leading-relaxed text-ink-500 dark:text-ink-300">
                        {faq.answer}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Social */}
          <div className="card p-6">
            <h2 className="section-title mb-4">
              Stay connected
            </h2>
            <div className="flex flex-wrap gap-2">
              <a
                href="#"
                className="btn-secondary btn-sm"
              >
                <Globe className="w-4 h-4" />
                Instagram
              </a>
              <a
                href="#"
                className="btn-secondary btn-sm"
              >
                <Share2 className="w-4 h-4" />
                Twitter
              </a>
              <a
                href="#"
                className="btn-secondary btn-sm"
              >
                <ExternalLink className="w-4 h-4" />
                LinkedIn
              </a>
            </div>
            <p className="mt-3 text-[0.75rem] text-ink-500 dark:text-ink-400">
              Follow us for platform updates, freelancing tips, and student
              opportunities.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

export default ContactPage;
