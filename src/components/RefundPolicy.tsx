import { Link } from "react-router-dom";
import { Helmet } from "react-helmet-async";

/**
 * Refund & cancellation policy. Razorpay requires a publicly reachable refund
 * policy for account activation and Route onboarding.
 */
export function RefundPolicy() {
  return (
    <div className="min-h-screen bg-gray-50 dark:bg-dark-bg py-12 px-4">
      <Helmet>
        <title>Refund & Cancellation Policy | CollegeGig</title>
        <meta
          name="description"
          content="How refunds, cancellations and escrow disputes work on CollegeGig."
        />
        <link rel="canonical" href="https://www.collegegig.in/refunds" />
      </Helmet>

      <div className="card mx-auto max-w-3xl p-7 md:p-10">
        <Link to="/" className="font-mono text-xs uppercase tracking-[0.12em] text-ink-500 transition-colors hover:text-ink-900 dark:text-ink-400 dark:hover:text-ink-100">← Back to CollegeGig</Link>
        <h1 className="page-title mt-3">
          Refund &amp; Cancellation Policy
        </h1>
        <p className="page-subtitle mt-2">
          Last updated: 30 December 2026
        </p>

        <div className="mt-8 space-y-7 text-[0.875rem] leading-relaxed text-ink-600 dark:text-ink-300">
          <section>
            <h2 className="section-title mb-2">1. Escrow model</h2>
            <p>
              When a client accepts a proposal or hires a freelancer, the payment is collected
              upfront and held in escrow through our payment partner (Razorpay). The freelancer
              is paid only after the client approves the delivery, or automatically after the
              3-day review window following a submission.
            </p>
          </section>

          <section>
            <h2 className="section-title mb-2">2. Refunds</h2>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                <strong>Before work starts:</strong> if an order is cancelled while escrow is
                still funded and no work has been delivered, the client is refunded in full.
              </li>
              <li>
                <strong>Declined direct hire:</strong> a freelancer can decline an active order
                before delivering any work. The order is cancelled and the client is refunded
                in full.
              </li>
              <li>
                <strong>Late delivery:</strong> if the freelancer misses the deadline plus the
                24-hour grace period, the client may cancel the order and receive a full refund
                of the escrowed amount.
              </li>
              <li>
                <strong>Support decision:</strong> if both parties cannot agree, support reviews
                the delivery, chat history and submitted evidence, and can refund the client in
                full, release the funds to the freelancer in full, or split the escrow (a partial
                refund to the client and the rest to the freelancer). Support can also close a
                ticket without moving escrow when no refund is due. The decision is recorded with
                written notes.
              </li>
              <li>
                <strong>Platform fee:</strong> the 10% platform fee is deducted only from amounts
                released to a freelancer. Refunded orders carry no platform fee.
              </li>
            </ul>
          </section>

          <section>
            <h2 className="section-title mb-2">3. Refund timelines</h2>
            <p>
              Approved refunds are initiated within 1–2 business days and are credited to the
              original payment method. Banks and card networks typically take 5–7 working days
              to reflect the amount. Refunds are always returned to the original payer; we cannot
              redirect a refund to a different account.
            </p>
          </section>

          <section>
            <h2 className="section-title mb-2">4. Non-refundable cases</h2>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>Work already approved and released from escrow.</li>
              <li>
                An order that is already completed or cancelled. A dispute can only be raised
                while the order is in progress, before the client approves the delivery or the
                3-day auto-completion window ends.
              </li>
              <li>Off-platform payments made outside CollegeGig.</li>
            </ul>
          </section>

          <section>
            <h2 className="section-title mb-2">5. Cancellations</h2>
            <p>
              Either party may ask support to cancel an order before work is delivered. Freelancers
              can decline an active order before delivering work, which cancels the order and
              refunds the client. Clients can self-cancel explicitly late orders. Cancelling an
              order under dispute requires a support decision so the escrowed funds are settled
              correctly.
            </p>
          </section>

          <section>
            <h2 className="section-title mb-2">6. Contact</h2>
            <p>
              For any refund question, email{" "}
              <a href="mailto:support@collegegig.in" className="text-primary-600 hover:underline dark:text-primary-400">
                support@collegegig.in
              </a>{" "}
              with your order ID, or open a support ticket from your dashboard. We reply within
              one business day (Mon–Sat, 9 AM–6 PM IST).
            </p>
          </section>
        </div>

        <div className="border-t border-gray-200 dark:border-dark-border pt-6 mt-8 flex flex-col sm:flex-row gap-4">
          <Link to="/terms" className="text-primary-600 hover:underline text-sm font-medium dark:text-primary-400">
            Terms of Service →
          </Link>
          <Link to="/privacy" className="text-primary-600 hover:underline text-sm font-medium dark:text-primary-400">
            Privacy Policy →
          </Link>
        </div>
      </div>
    </div>
  );
}

export default RefundPolicy;
