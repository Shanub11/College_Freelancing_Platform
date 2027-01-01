/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as accounts from "../accounts.js";
import type * as adminHelpers from "../adminHelpers.js";
import type * as adminOps from "../adminOps.js";
import type * as auth from "../auth.js";
import type * as authProviders from "../authProviders.js";
import type * as categories from "../categories.js";
import type * as chat from "../chat.js";
import type * as chatBackfill from "../chatBackfill.js";
import type * as contact from "../contact.js";
import type * as crons from "../crons.js";
import type * as dataExport from "../dataExport.js";
import type * as disputes from "../disputes.js";
import type * as email from "../email.js";
import type * as emailVerification from "../emailVerification.js";
import type * as emailVerificationActions from "../emailVerificationActions.js";
import type * as gigs from "../gigs.js";
import type * as http from "../http.js";
import type * as lib_accountStatus from "../lib/accountStatus.js";
import type * as lib_adminBootstrap from "../lib/adminBootstrap.js";
import type * as lib_brevo from "../lib/brevo.js";
import type * as lib_emailVerification from "../lib/emailVerification.js";
import type * as lib_encryption from "../lib/encryption.js";
import type * as lib_fees from "../lib/fees.js";
import type * as lib_fileAccess from "../lib/fileAccess.js";
import type * as lib_functionRefs from "../lib/functionRefs.js";
import type * as lib_googleClientId from "../lib/googleClientId.js";
import type * as lib_googleOAuth from "../lib/googleOAuth.js";
import type * as lib_messageCipher from "../lib/messageCipher.js";
import type * as lib_messageFormat from "../lib/messageFormat.js";
import type * as lib_orderState from "../lib/orderState.js";
import type * as lib_orderTimeouts from "../lib/orderTimeouts.js";
import type * as lib_otp from "../lib/otp.js";
import type * as lib_passwordPolicy from "../lib/passwordPolicy.js";
import type * as lib_paymentsGate from "../lib/paymentsGate.js";
import type * as lib_publicProfile from "../lib/publicProfile.js";
import type * as lib_rateWindow from "../lib/rateWindow.js";
import type * as lib_resetToken from "../lib/resetToken.js";
import type * as lib_resetTokenCrypto from "../lib/resetTokenCrypto.js";
import type * as lib_sentry from "../lib/sentry.js";
import type * as lib_uploads from "../lib/uploads.js";
import type * as logs from "../logs.js";
import type * as moderation from "../moderation.js";
import type * as ops from "../ops.js";
import type * as password from "../password.js";
import type * as paymentActions from "../paymentActions.js";
import type * as payments from "../payments.js";
import type * as profiles from "../profiles.js";
import type * as progression from "../progression.js";
import type * as projectRequests from "../projectRequests.js";
import type * as projects from "../projects.js";
import type * as proposals from "../proposals.js";
import type * as rateLimiter from "../rateLimiter.js";
import type * as razorpay from "../razorpay.js";
import type * as recommendations from "../recommendations.js";
import type * as reviews from "../reviews.js";
import type * as router from "../router.js";
import type * as storage from "../storage.js";
import type * as uploads from "../uploads.js";
import type * as verification from "../verification.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  accounts: typeof accounts;
  adminHelpers: typeof adminHelpers;
  adminOps: typeof adminOps;
  auth: typeof auth;
  authProviders: typeof authProviders;
  categories: typeof categories;
  chat: typeof chat;
  chatBackfill: typeof chatBackfill;
  contact: typeof contact;
  crons: typeof crons;
  dataExport: typeof dataExport;
  disputes: typeof disputes;
  email: typeof email;
  emailVerification: typeof emailVerification;
  emailVerificationActions: typeof emailVerificationActions;
  gigs: typeof gigs;
  http: typeof http;
  "lib/accountStatus": typeof lib_accountStatus;
  "lib/adminBootstrap": typeof lib_adminBootstrap;
  "lib/brevo": typeof lib_brevo;
  "lib/emailVerification": typeof lib_emailVerification;
  "lib/encryption": typeof lib_encryption;
  "lib/fees": typeof lib_fees;
  "lib/fileAccess": typeof lib_fileAccess;
  "lib/functionRefs": typeof lib_functionRefs;
  "lib/googleClientId": typeof lib_googleClientId;
  "lib/googleOAuth": typeof lib_googleOAuth;
  "lib/messageCipher": typeof lib_messageCipher;
  "lib/messageFormat": typeof lib_messageFormat;
  "lib/orderState": typeof lib_orderState;
  "lib/orderTimeouts": typeof lib_orderTimeouts;
  "lib/otp": typeof lib_otp;
  "lib/passwordPolicy": typeof lib_passwordPolicy;
  "lib/paymentsGate": typeof lib_paymentsGate;
  "lib/publicProfile": typeof lib_publicProfile;
  "lib/rateWindow": typeof lib_rateWindow;
  "lib/resetToken": typeof lib_resetToken;
  "lib/resetTokenCrypto": typeof lib_resetTokenCrypto;
  "lib/sentry": typeof lib_sentry;
  "lib/uploads": typeof lib_uploads;
  logs: typeof logs;
  moderation: typeof moderation;
  ops: typeof ops;
  password: typeof password;
  paymentActions: typeof paymentActions;
  payments: typeof payments;
  profiles: typeof profiles;
  progression: typeof progression;
  projectRequests: typeof projectRequests;
  projects: typeof projects;
  proposals: typeof proposals;
  rateLimiter: typeof rateLimiter;
  razorpay: typeof razorpay;
  recommendations: typeof recommendations;
  reviews: typeof reviews;
  router: typeof router;
  storage: typeof storage;
  uploads: typeof uploads;
  verification: typeof verification;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
