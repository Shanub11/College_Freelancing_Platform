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

      <div className="max-w-3xl mx-auto bg-white dark:bg-dark-surface rounded-2xl shadow-sm border border-gray-100 dark:border-dark-border p-8">
        <Link to="/" className="text-sm text-primary-600 hover:underline">← Back to CollegeGig</Link>
        <h1 className="text-3xl font-bold text-gray-900 dark:text-white mt-4">
          Refund &amp; Cancellation Policy
        </h1>
        <p className="text-sm text-gray-500 dark:text-gray-400 mt-2">
          Last updated: 25 November 2026
        </p>

        <div className="mt-8 space-y-7 text-sm text-gray-600 dark:text-gray-300 leading-relaxed">
          <section>
            <h2 className="text-lg font-bold text-gray-900 dark:text-white mb-2">1. Escrow model</h2>
            <p>
              When a client accepts a proposal or hires a freelancer, the payment is collected
              upfront and held in escrow through our payment partner (Razorpay). The freelancer
              is paid only after the client approves the delivery, or automatically after the
              3-day review window following a submission.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-gray-900 dark:text-white mb-2">2. Refunds</h2>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                <strong>Before work starts:</strong> if an order is cancelled while escrow is
                still funded and no work has been submitted, the client is refunded in full.
              </li>
              <li>
                <strong>Late delivery:</strong> if the freelancer misses the deadline plus the
                24-hour grace period, the client may cancel the order and receive a full refund
                of the escrowed amount.
              </li>
              <li>
                <strong>Disputes:</strong> if both parties cannot agree, support reviews the
                delivery, chat history and submitted evidence, and either refunds the client or
                releases the funds to the freelancer. The decision is recorded with written notes.
              </li>
              <li>
                <strong>Platform fee:</strong> the 10% platform fee is deducted only from amounts
                released to a freelancer. Refunded orders carry no platform fee.
              </li>
            </ul>
          </section>

          <section>
            <h2 className="text-lg font-bold text-gray-900 dark:text-white mb-2">3. Refund timelines</h2>
            <p>
              Approved refunds are initiated within 1–2 business days and are credited to the
              original payment method. Banks and card networks typically take 5–7 working days
              to reflect the amount. Refunds are always returned to the original payer; we cannot
              redirect a refund to a different account.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-gray-900 dark:text-white mb-2">4. Non-refundable cases</h2>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>Work already approved and released from escrow.</li>
              <li>
                A dispute raised more than 14 days after the order was completed or auto-completed.
              </li>
              <li>Off-platform payments made outside CollegeGig.</li>
            </ul>
          </section>

          <section>
            <h2 className="text-lg font-bold text-gray-900 dark:text-white mb-2">5. Cancellations</h2>
            <p>
              Either party may ask support to cancel an order before work is delivered. Clients
              can self-cancel explicitly late orders. Cancelling an order under dispute requires
              a support decision so the escrowed funds are settled correctly.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-gray-900 dark:text-white mb-2">6. Contact</h2>
            <p>
              For any refund question, email{" "}
              <a href="mailto:support@collegegig.in" className="text-primary-600 hover:underline">
                support@collegegig.in
              </a>{" "}
              with your order ID, or open a support ticket from your dashboard. We reply within
              one business day (Mon–Sat, 9 AM–6 PM IST).
            </p>
          </section>
        </div>

        <div className="border-t border-gray-200 dark:border-dark-border pt-6 mt-8 flex flex-col sm:flex-row gap-4">
          <Link to="/terms" className="text-primary-600 hover:underline text-sm font-medium">
            Terms of Service →
          </Link>
          <Link to="/privacy" className="text-primary-600 hover:underline text-sm font-medium">
            Privacy Policy →
          </Link>
        </div>
      </div>
    </div>
  );
}

export default RefundPolicy;
