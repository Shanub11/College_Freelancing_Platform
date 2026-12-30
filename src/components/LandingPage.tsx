import { useState } from "react";
import { Helmet } from "react-helmet-async";
import { useTheme } from "../hooks/useTheme";
import { SignInForm } from "../SignInForm";
import { ArrowUpRight, Check, Moon, Sun } from "lucide-react";

const DISCIPLINES = [
  {
    name: "Development",
    detail: "React and Next.js builds, landing pages, API wiring, bug fixes.",
  },
  {
    name: "Design",
    detail: "Product UI, brand identity, Figma prototypes, design systems.",
  },
  {
    name: "Writing",
    detail: "Long-form articles, technical documentation, launch copy.",
  },
  {
    name: "Video",
    detail: "Short-form editing, colour grading, captions, thumbnails.",
  },
  {
    name: "Data",
    detail: "Cleaning, dashboards, notebooks, survey analysis.",
  },
  {
    name: "Tutoring",
    detail: "Coursework support, interview prep, subject walkthroughs.",
  },
];

const CLIENT_STEPS = [
  { title: "Post the brief", detail: "Scope, budget and deadline. Takes about two minutes and costs nothing." },
  { title: "Review proposals", detail: "Compare verified students on samples, ratings and price — not on sales copy." },
  { title: "Fund the escrow", detail: "Your payment is held by Razorpay and only moves when you approve the work, or automatically 3 days after delivery." },
  { title: "Approve and release", detail: "Review the delivery. Request a revision or release funds from the order page." },
];

const STUDENT_STEPS = [
  { title: "Verify your student status", detail: "Upload a college ID. Verification keeps the marketplace credible for everyone." },
  { title: "Publish gigs or send proposals", detail: "Set your own price and delivery window. No bidding wars, no race to the bottom." },
  { title: "Deliver in the workspace", detail: "Files, messages and revisions stay attached to the order, not lost in email." },
  { title: "Get paid on release", detail: "Payouts land in your bank account through Razorpay Route once the client approves, or automatically 3 days after delivery." },
];

const FAQS = [
  {
    q: "How do I know a student is who they say they are?",
    a: "Freelancers upload a college-issued student ID and a college email address. Our team reviews the submission before a verified badge is issued. Freelancers must be verified before they can publish a gig or submit a proposal.",
  },
  {
    q: "When does money actually leave the client's account?",
    a: "At hiring, the client pays the full order value into an escrow account held by our payment partner. The freelancer sees that the order is funded and starts work. Funds are released only on client approval, automatic completion after the review window, or a support decision.",
  },
  {
    q: "What happens if the work is not delivered?",
    a: "Either party can open a dispute from the order page while the order is still in progress. Completed and cancelled orders cannot be disputed. The client can extend the deadline, request up to 2 revisions, or cancel a late order after the 24-hour grace period for a full refund. Support can refund the client in full, release the escrow to the freelancer in full, or split the escrow between the parties. Every decision is logged against the order.",
  },
  {
    q: "What does CollegeGig charge?",
    a: "CollegeGig charges a 10% platform fee. It is deducted from the freelancer's payout, so the client pays the agreed order price. Freelancers see the fee and their net payout when they submit a proposal and in the order details.",
  },
];

function ThemeToggle() {
  const { resolvedTheme, toggleTheme } = useTheme();
  const isDark = resolvedTheme === "dark";
  return (
    <button
      onClick={toggleTheme}
      className="btn-icon"
      aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
    >
      {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
    </button>
  );
}

function Wordmark({ compact = false }: { compact?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <span className="h-8 w-8 rounded bg-ink-900 dark:bg-ink-50 text-ink-50 dark:text-ink-900 flex items-center justify-center font-display text-[15px] leading-none pt-0.5">
        CG
      </span>
      {!compact && (
        <span className="font-display text-[1.35rem] leading-none tracking-[-0.01em] text-ink-900 dark:text-white">
          CollegeGig
        </span>
      )}
    </span>
  );
}

export function LandingPage() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  return (
    <div className="min-h-screen bg-[#F7F5EF] dark:bg-dark-bg text-ink-900 dark:text-ink-100">
      <Helmet>
        <title>CollegeGig — Hire verified student freelancers in India</title>
        <meta
          name="description"
          content="Verified Indian college students for development, design, writing, video and data work. Escrow-protected payments with releases on client approval and a reviewed dispute process."
        />
      </Helmet>

      {/* ── Header ─────────────────────────────────────────── */}
      <header className="sticky top-0 z-40 border-b border-ink-200/80 dark:border-dark-border bg-[#F7F5EF]/90 dark:bg-dark-bg/90 backdrop-blur-sm">
        <div className="section-container flex h-16 items-center justify-between">
          <a href="/" className="flex items-center" aria-label="CollegeGig home">
            <Wordmark />
          </a>

          <nav className="hidden md:flex items-center gap-7 text-[0.875rem]">
            <a href="#disciplines" className="text-ink-600 dark:text-ink-300 hover:text-ink-900 dark:hover:text-white transition-colors">
              Disciplines
            </a>
            <a href="#process" className="text-ink-600 dark:text-ink-300 hover:text-ink-900 dark:hover:text-white transition-colors">
              How it works
            </a>
            <a href="#escrow" className="text-ink-600 dark:text-ink-300 hover:text-ink-900 dark:hover:text-white transition-colors">
              Payments
            </a>
            <a href="#faq" className="text-ink-600 dark:text-ink-300 hover:text-ink-900 dark:hover:text-white transition-colors">
              FAQ
            </a>
            <a href="/contact" className="text-ink-600 dark:text-ink-300 hover:text-ink-900 dark:hover:text-white transition-colors">
              Contact
            </a>
          </nav>

          <div className="flex items-center gap-1.5">
            <ThemeToggle />
            <a href="#start" className="hidden sm:inline-flex btn-primary">
              Get started
              <ArrowUpRight className="h-3.5 w-3.5" />
            </a>
            <button
              className="btn-icon md:hidden"
              onClick={() => setMobileMenuOpen((o) => !o)}
              aria-label="Toggle menu"
              aria-expanded={mobileMenuOpen}
            >
              <span className="block w-5 border-t border-current" />
              <span className="mt-1.5 block w-5 border-t border-current" />
            </button>
          </div>
        </div>

        {mobileMenuOpen && (
          <div className="md:hidden border-t border-ink-200 dark:border-dark-border bg-[#F7F5EF] dark:bg-dark-bg">
            <div className="section-container flex flex-col py-3 text-sm">
              {[
                ["Disciplines", "#disciplines"],
                ["How it works", "#process"],
                ["Payments", "#escrow"],
                ["FAQ", "#faq"],
                ["Contact", "/contact"],
              ].map(([label, href]) => (
                <a
                  key={href}
                  href={href}
                  onClick={() => setMobileMenuOpen(false)}
                  className="py-2.5 text-ink-700 dark:text-ink-200 border-b border-ink-100 dark:border-dark-border last:border-0"
                >
                  {label}
                </a>
              ))}
            </div>
          </div>
        )}
      </header>

      {/* ── Hero ───────────────────────────────────────────── */}
      <section className="border-b border-ink-200 dark:border-dark-border">
        <div className="section-container grid gap-14 py-16 lg:grid-cols-[1.15fr_0.85fr] lg:gap-20 lg:py-24">
          <div className="max-w-xl">
            <p className="eyebrow">Student talent · Verified · India</p>
            <h1 className="mt-5 display-xl text-ink-900 dark:text-white">
              Hire students who
              <em className="italic text-accent"> ship</em>, not students who promise.
            </h1>
            <p className="mt-6 prose-lede max-w-lg">
              CollegeGig is a curated marketplace of verified Indian college students.
              You post the brief, compare real samples, and pay into escrow that only
              releases when the work is accepted.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3">
              <a href="#start" className="btn-primary btn-lg px-5">
                Hire a student
                <ArrowUpRight className="h-4 w-4" strokeWidth={1.75} />
              </a>
              <a href="#process" className="btn-secondary btn-lg px-5">
                How it works
              </a>
            </div>

            <ul className="mt-10 grid gap-x-6 gap-y-2.5 text-sm text-ink-600 dark:text-ink-300 sm:grid-cols-2">
              {[
                "Student ID verified before listing",
                "Escrow held by Razorpay",
                "Escrow released on approval",
                "Disputes reviewed by a human",
              ].map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <Check className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-accent" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          {/* Auth card */}
          <div id="start" className="scroll-mt-24">
            <div className="rounded-lg border border-ink-200 dark:border-dark-border bg-white dark:bg-dark-surface p-6 sm:p-7 shadow-card">
              <div className="flex items-baseline justify-between gap-4">
                <h2 className="font-display text-2xl text-ink-900 dark:text-white">Create your account</h2>
                <span className="font-mono text-xs uppercase tracking-[0.16em] text-ink-500 dark:text-ink-400">
                  Free
                </span>
              </div>
              <p className="mt-1.5 text-sm text-ink-500 dark:text-ink-400">
                One account for hiring and freelancing. Switch roles any time.
              </p>
              <div className="mt-5">
                <SignInForm />
              </div>
            </div>

            {/* A concrete example of the order ledger, so the escrow promise is
                observable instead of abstract. */}
            <div className="mt-8 rounded border border-ink-200 dark:border-dark-border bg-white dark:bg-dark-surface overflow-hidden">
              <div className="flex items-center justify-between border-b border-ink-200 dark:border-dark-border px-4 py-2.5">
                <span className="font-mono text-xs uppercase tracking-[0.16em] text-ink-500 dark:text-ink-400">
                  Order example
                </span>
                <span className="font-mono text-xs text-ink-500 dark:text-ink-400">CG-1042</span>
              </div>
              <div className="px-4 py-3 space-y-2 text-[13px]">
                <div className="flex justify-between">
                  <span className="text-ink-500 dark:text-ink-400">Landing page build</span>
                  <span className="font-mono text-ink-800 dark:text-ink-100">₹12,000</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-ink-500 dark:text-ink-400">Held in escrow</span>
                  <span className="font-mono text-ink-800 dark:text-ink-100">₹12,000</span>
                </div>
                <div className="flex justify-between border-t border-dashed border-ink-200 dark:border-dark-border pt-2">
                  <span className="text-ink-500 dark:text-ink-400">Released on approval</span>
                  <span className="font-mono text-accent dark:text-[var(--color-accent)]">pending</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ── Platform facts (no vanity metrics) ─────────────── */}
      <section className="border-b border-ink-200 dark:border-dark-border bg-white dark:bg-dark-surface">
        <div className="section-container grid gap-6 py-8 sm:grid-cols-2 lg:grid-cols-4">
          {[
            ["Escrow", "Funds held by Razorpay Route"],
            ["Verification", "Student ID checked by our team"],
            ["Releases", "Client-approved or auto-complete"],
            ["Support", "Tickets tied to the order"],
          ].map(([label, value]) => (
            <div key={label} className="border-l border-ink-200 dark:border-dark-border pl-4">
              <p className="font-mono text-xs uppercase tracking-[0.16em] text-ink-500 dark:text-ink-400">{label}</p>
              <p className="mt-1.5 text-sm text-ink-700 dark:text-ink-200">{value}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ── Disciplines ────────────────────────────────────── */}
      <section id="disciplines" className="scroll-mt-20 border-b border-ink-200 dark:border-dark-border">
        <div className="section-container py-16 lg:py-20">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="eyebrow">What you can hire for</p>
              <h2 className="mt-3 display-lg text-ink-900 dark:text-white">Six disciplines, one bar for quality.</h2>
            </div>
            <p className="max-w-sm text-sm text-ink-500 dark:text-ink-400">
              Every freelancer is a current student. Scope is priced per deliverable, so
              you always know what a completed piece of work costs.
            </p>
          </div>

          <div className="mt-10 grid border-l border-t border-ink-200 dark:border-dark-border sm:grid-cols-2 lg:grid-cols-3">
            {DISCIPLINES.map((d, i) => (
              <div
                key={d.name}
                className="group border-b border-r border-ink-200 dark:border-dark-border px-5 py-6"
              >
                <div className="flex items-baseline justify-between">
                  <h3 className="text-lg font-medium text-ink-900 dark:text-white">{d.name}</h3>
                  <span className="font-mono text-xs text-ink-300">0{i + 1}</span>
                </div>
                <p className="mt-1.5 text-sm leading-relaxed text-ink-500 dark:text-ink-400">{d.detail}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── Process ────────────────────────────────────────── */}
      <section id="process" className="scroll-mt-20 border-b border-ink-200 dark:border-dark-border bg-white dark:bg-dark-surface">
        <div className="section-container py-16 lg:py-20">
          <p className="eyebrow">How it works</p>
          <h2 className="mt-3 display-lg max-w-2xl text-ink-900 dark:text-white">
            A short, observable process for both sides.
          </h2>

          <div className="mt-12 grid gap-12 lg:grid-cols-2 lg:gap-20">
            <div>
              <h3 className="font-mono text-xs uppercase tracking-[0.16em] text-ink-500 dark:text-ink-400 pb-3 border-b border-ink-200 dark:border-dark-border">
                For clients
              </h3>
              <ol className="mt-2">
                {CLIENT_STEPS.map((step, i) => (
                  <li key={step.title} className="flex gap-5 py-5 border-b border-ink-100 dark:border-dark-border last:border-0">
                    <span className="font-mono text-xs text-ink-500 dark:text-ink-400 pt-1">0{i + 1}</span>
                    <div>
                      <h4 className="text-[0.95rem] font-medium text-ink-900 dark:text-white">{step.title}</h4>
                      <p className="mt-1 text-sm leading-relaxed text-ink-500 dark:text-ink-400">{step.detail}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>

            <div>
              <h3 className="font-mono text-xs uppercase tracking-[0.16em] text-ink-500 dark:text-ink-400 pb-3 border-b border-ink-200 dark:border-dark-border">
                For students
              </h3>
              <ol className="mt-2">
                {STUDENT_STEPS.map((step, i) => (
                  <li key={step.title} className="flex gap-5 py-5 border-b border-ink-100 dark:border-dark-border last:border-0">
                    <span className="font-mono text-xs text-ink-500 dark:text-ink-400 pt-1">0{i + 1}</span>
                    <div>
                      <h4 className="text-[0.95rem] font-medium text-ink-900 dark:text-white">{step.title}</h4>
                      <p className="mt-1 text-sm leading-relaxed text-ink-500 dark:text-ink-400">{step.detail}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </div>
      </section>

      {/* ── Escrow ─────────────────────────────────────────── */}
      <section id="escrow" className="scroll-mt-20 border-b border-ink-200 dark:border-dark-border">
        <div className="section-container grid gap-12 py-16 lg:grid-cols-[0.9fr_1.1fr] lg:gap-20 lg:py-20">
          <div>
            <p className="eyebrow">Payments</p>
            <h2 className="mt-3 display-lg text-ink-900 dark:text-white">
              The money moves once, and only when it should.
            </h2>
            <p className="mt-5 text-sm leading-relaxed text-ink-600 dark:text-ink-300 max-w-md">
              Students should not chase invoices and clients should not pay for work they
              have not seen. Escrow removes both risks from the first message.
            </p>
            <div className="mt-7 rounded border border-ink-200 dark:border-dark-border bg-white dark:bg-dark-surface p-4">
              <p className="font-mono text-xs uppercase tracking-[0.16em] text-ink-500 dark:text-ink-400">Settlement</p>
              <p className="mt-1.5 text-sm text-ink-700 dark:text-ink-200">
                Razorpay Route · UPI, cards and netbanking · 10% platform fee deducted from the freelancer's payout.
              </p>
            </div>
          </div>

          <ol className="grid gap-px bg-ink-200 dark:bg-dark-border border border-ink-200 dark:border-dark-border rounded overflow-hidden sm:grid-cols-2">
            {[
              ["01", "Client funds the order", "Full order value is captured into escrow as soon as a proposal is accepted."],
              ["02", "Student delivers", "Work is submitted in the order workspace with files and notes attached."],
              ["03", "Client reviews", "Approve, request up to 2 revisions, or extend the deadline."],
              ["04", "Funds release", "Payout goes to the student's bank account. Refunds follow the same ledger."],
            ].map(([n, title, detail]) => (
              <li key={n} className="bg-[#F7F5EF] dark:bg-dark-surface p-6">
                <span className="font-mono text-xs text-accent dark:text-[var(--color-accent)]">{n}</span>
                <h3 className="mt-3 text-[0.95rem] font-medium text-ink-900 dark:text-white">{title}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-ink-500 dark:text-ink-400">{detail}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* ── FAQ ────────────────────────────────────────────── */}
      <section id="faq" className="scroll-mt-20 border-b border-ink-200 dark:border-dark-border bg-white dark:bg-dark-surface">
        <div className="section-container py-16 lg:py-20 grid gap-10 lg:grid-cols-[0.7fr_1.3fr]">
          <div>
            <p className="eyebrow">Questions</p>
            <h2 className="mt-3 font-display text-3xl text-ink-900 dark:text-white">The things people ask before their first order.</h2>
            <p className="mt-4 text-sm text-ink-500 dark:text-ink-400">
              Still unsure?{" "}
              <a href="/contact" className="underline underline-offset-2 text-ink-800 dark:text-ink-100">
                Talk to us
              </a>
              . We answer within one working day.
            </p>
          </div>

          <div className="divide-y divide-ink-200 dark:divide-dark-border border-y border-ink-200 dark:border-dark-border">
            {FAQS.map((item) => (
              <details key={item.q} className="group py-4">
                <summary className="flex cursor-pointer list-none items-start justify-between gap-6 text-[0.95rem] font-medium text-ink-900 dark:text-white">
                  {item.q}
                  <span className="mt-1 font-mono text-ink-500 dark:text-ink-400 transition-transform group-open:rotate-45">+</span>
                </summary>
                <p className="mt-2.5 max-w-2xl text-sm leading-relaxed text-ink-500 dark:text-ink-400">{item.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      {/* ── Closing CTA ────────────────────────────────────── */}
      <section className="bg-ink-900 dark:bg-black text-[#F7F5EF]">
        <div className="section-container grid gap-8 py-16 md:grid-cols-[1.4fr_0.6fr] md:items-end lg:py-20">
          <div>
            <p className="font-mono text-xs uppercase tracking-[0.18em] text-[#F7F5EF]/70 dark:text-ink-400">Start today</p>
            <h2 className="mt-4 display-lg max-w-2xl text-[#F7F5EF]">
              A verified student can start on your brief this week.
            </h2>
          </div>
          <div className="flex flex-col gap-3 sm:flex-row md:flex-col md:items-stretch">
            <a href="#start" className="inline-flex items-center justify-center gap-2 rounded bg-[#F7F5EF] px-6 py-3 text-sm font-medium text-ink-900 hover:bg-white transition-colors">
              Create an account
              <ArrowUpRight className="h-4 w-4" />
            </a>
            <a href="/contact" className="inline-flex items-center justify-center rounded border border-ink-600 px-6 py-3 text-sm font-medium text-[#F7F5EF] hover:border-ink-400 transition-colors">
              Talk to the team
            </a>
          </div>
        </div>
      </section>

      {/* ── Footer ─────────────────────────────────────────── */}
      <footer className="bg-[#F7F5EF] dark:bg-dark-bg">
        <div className="section-container grid gap-10 py-12 md:grid-cols-4">
          <div>
            <Wordmark />
            <p className="mt-4 max-w-xs text-sm leading-relaxed text-ink-500 dark:text-ink-400">
              A student marketplace built around verification, escrow and a dispute
              process with a human at the end of it.
            </p>
          </div>

          {[
            {
              title: "Platform",
              links: [
                ["Disciplines", "#disciplines"],
                ["How it works", "#process"],
                ["Payments", "#escrow"],
                ["FAQ", "#faq"],
              ],
            },
            {
              title: "Company",
              links: [
                ["Contact", "/contact"],
                ["Terms of Service", "/terms"],
                ["Privacy Policy", "/privacy"],
                ["Refund Policy", "/refunds"],
              ],
            },
            {
              title: "For students",
              links: [
                ["Create an account", "#start"],
                ["Verification", "#process"],
                ["Payouts", "#escrow"],
              ],
            },
          ].map((col) => (
            <div key={col.title}>
              <h3 className="font-mono text-xs uppercase tracking-[0.16em] text-ink-500 dark:text-ink-400">{col.title}</h3>
              <ul className="mt-3 space-y-2 text-sm">
                {col.links.map(([label, href]) => (
                  <li key={label}>
                    <a href={href} className="text-ink-600 dark:text-ink-300 hover:text-ink-900 dark:hover:text-white transition-colors">
                      {label}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div className="border-t border-ink-200 dark:border-dark-border">
          <div className="section-container flex flex-col gap-2 py-5 text-xs text-ink-500 dark:text-ink-400 sm:flex-row sm:items-center sm:justify-between">
            <p>© {new Date().getFullYear()} CollegeGig. All rights reserved.</p>
            <p className="font-mono uppercase tracking-[0.14em]">Made in India</p>
          </div>
        </div>
      </footer>
    </div>
  );
}
