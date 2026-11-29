import { Link } from "react-router-dom";
import { Helmet } from "react-helmet-async";

export function NotFound() {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-gray-50 dark:bg-dark-bg px-4 text-center">
      <Helmet>
        <title>Page not found | CollegeGig</title>
        <meta name="robots" content="noindex" />
      </Helmet>
      <p className="text-6xl font-black text-primary-600">404</p>
      <h1 className="mt-4 font-display text-[2rem] leading-tight text-gray-900 dark:text-white">
        We couldn't find that page
      </h1>
      <p className="mt-2 text-gray-500 dark:text-gray-400 max-w-md">
        The link may be broken or the page may have moved. Try heading back to your
        dashboard, or browse gigs from the home page.
      </p>
      <div className="mt-6 flex flex-wrap gap-3 justify-center">
        <Link to="/dashboard" className="btn-primary !py-2.5 !px-6">Go to dashboard</Link>
        <Link to="/" className="btn-secondary !py-2.5 !px-6">Back to home</Link>
      </div>
    </div>
  );
}

export default NotFound;
