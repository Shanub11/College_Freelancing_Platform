import { Link } from "react-router-dom";
import { Helmet } from "react-helmet-async";

export function NotFound() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#F7F5EF] dark:bg-dark-bg px-4 text-center">
      <Helmet>
        <title>Page not found | CollegeGig</title>
        <meta name="robots" content="noindex" />
      </Helmet>
      <p className="font-mono text-[11px] uppercase tracking-[0.24em] text-ink-500 dark:text-ink-400">Error 404</p>
      <h1 className="mt-3 font-display text-[2.25rem] leading-tight text-ink-900 dark:text-ink-50">
        We couldn't find that page
      </h1>
      <p className="mt-2 max-w-md text-[0.9375rem] leading-relaxed text-ink-500 dark:text-ink-400">
        The link may be broken or the page may have moved. Try heading back to your
        dashboard, or browse gigs from the home page.
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-2">
        <Link to="/dashboard" className="btn-primary">Go to dashboard</Link>
        <Link to="/" className="btn-secondary">Back to home</Link>
      </div>
    </div>
  );
}

export default NotFound;
