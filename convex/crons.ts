import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// Checks old pending payments against Razorpay and applies captures that the
// webhook missed. It only calls the same `markAsFunded` checks as the webhook.
crons.interval(
  "reconcile pending Razorpay payments",
  { minutes: 15 },
  internal.paymentActions.reconcilePendingPayments,
  {}
);

export default crons;
