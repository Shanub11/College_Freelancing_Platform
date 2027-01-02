import { useState, useEffect, useRef } from "react";
import { useQuery, usePaginatedQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { useNavigate, Link } from "react-router-dom";
import { Id } from "../../convex/_generated/dataModel";
import { Helmet } from "react-helmet-async";
import { useDebounce } from "../hooks/useDebounce";
import LoadingState from "./LoadingState";
import { sanitizeText } from "@/lib/sanitize";
import { Search, X, Briefcase, ClipboardList, GraduationCap, Star, Clock, CheckCircle2, ArrowRight } from "lucide-react";

interface GigBrowserProps {
  userType: "freelancer" | "client";
  onViewProfile?: (userId: Id<"users">) => void;
  hideHeader?: boolean;
}

function parsePrice(value: string): number | undefined {
  if (value.trim() === "") return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function GigBrowser({ userType, onViewProfile, hideHeader }: GigBrowserProps) {
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("");
  const [minPrice, setMinPrice] = useState("");
  const [maxPrice, setMaxPrice] = useState("");
  const [minRating, setMinRating] = useState(""); // "" | "3" | "4" | "4.5"
  const debouncedSearch = useDebounce(searchTerm, 300);
  const debouncedMinPrice = useDebounce(minPrice, 300);
  const debouncedMaxPrice = useDebounce(maxPrice, 300);
  const [showFilters, setShowFilters] = useState(true);
  const lastScrollY = useRef(0);

  useEffect(() => {
    const handleScroll = () => {
      const currentScrollY = window.scrollY;
      if (currentScrollY > lastScrollY.current && currentScrollY > 80) {
        setShowFilters(false);
      } else {
        setShowFilters(true);
      }
      lastScrollY.current = currentScrollY;
    };

    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  const activeView = userType === "freelancer" ? "projects" : "gigs";
  const categories = useQuery(api.categories.getCategories) || [];

  const isGigs = activeView === "gigs";
  const trimmedSearch = debouncedSearch.trim();
  const parsedMinPrice = parsePrice(debouncedMinPrice);
  const parsedMaxPrice = parsePrice(debouncedMaxPrice);
  const parsedMinRating = minRating === "" ? undefined : Number(minRating);

  // One hook per query so Convex supplies the cursors and Load more state.
  // Inactive queries are skipped, and changing the filters resets to page one.
  const gigResults = usePaginatedQuery(
    api.gigs.getGigs,
    isGigs
      ? {
          ...(trimmedSearch ? { search: trimmedSearch } : {}),
          category: selectedCategory || undefined,
          minPrice: parsedMinPrice,
          maxPrice: parsedMaxPrice,
          minRating: parsedMinRating,
        }
      : "skip",
    { initialNumItems: 20 }
  );
  const projectResults = usePaginatedQuery(
    api.projects.getProjects,
    !isGigs && !trimmedSearch
      ? { category: selectedCategory || undefined }
      : "skip",
    { initialNumItems: 20 }
  );
  const projectSearchResults = usePaginatedQuery(
    api.projects.searchProjects,
    !isGigs && trimmedSearch
      ? { searchTerm: trimmedSearch, category: selectedCategory || undefined }
      : "skip",
    { initialNumItems: 20 }
  );

  const activeResults = isGigs
    ? gigResults
    : trimmedSearch
      ? projectSearchResults
      : projectResults;
  const searchResults = activeResults.results;
  const paginationStatus = activeResults.status;
  const loadMore = activeResults.loadMore;
  const isLoading = paginationStatus === "LoadingFirstPage";
  const hasActiveFilters = selectedCategory || minPrice || maxPrice || minRating;

  const clearAllFilters = () => {
    setSelectedCategory("");
    setMinPrice("");
    setMaxPrice("");
    setMinRating("");
    setSearchTerm("");
  };

  return (
    <div className="space-y-6">
      <Helmet>
        <title>{userType === "freelancer" ? "Find Projects | CollegeGig" : "Hire Student Freelancers | CollegeGig"}</title>
        <meta name="description" content={userType === "freelancer" ? "Browse freelance projects for college students in India." : "Discover and hire verified student freelancers."} />
      </Helmet>

      {!hideHeader && (
        <div>
          <h1 className="page-title">
            {userType === "freelancer" ? "Browse projects" : "Browse services"}
          </h1>
          <p className="page-subtitle">
            {userType === "freelancer" ? "Find projects that match your skills" : "Discover talented verified student freelancers"}
          </p>
        </div>
      )}

      {/* Search + Filters */}
      <div className={`card p-4 md:p-5 sticky z-10 transition-all duration-300 ${showFilters ? "top-20 opacity-100 translate-y-0" : "top-[-100px] opacity-0 translate-y-[-50px] pointer-events-none"
        }`}>
        <div className="flex flex-col gap-3">
          {/* Search row */}
          <div className="flex flex-col md:flex-row gap-3">
            <div className="flex-1 relative">
              <div className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-500 dark:text-ink-400">
                <Search className="h-4 w-4" strokeWidth={1.75} />
              </div>
              <input
                type="text"
                placeholder={`Search ${activeView === "gigs" ? "services" : "projects"}…`}
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="input-field pl-9"
                id="gig-search"
                aria-label={`Search ${activeView}`}
              />
              {searchTerm && searchTerm !== debouncedSearch && (
                <div className="absolute right-3.5 top-1/2 -translate-y-1/2">
                  <div className="h-4 w-4 animate-spin rounded-full border-2 border-ink-200 border-t-ink-500 dark:border-dark-border dark:border-t-ink-300" />
                </div>
              )}
            </div>
            <div className="md:w-56">
              <select
                value={selectedCategory}
                onChange={(e) => setSelectedCategory(e.target.value)}
                className="input-field"
                id="category-filter"
                aria-label="Filter by category"
              >
                <option value="">All Categories</option>
                {categories.map((c) => <option key={c._id} value={c.name}>{c.name}</option>)}
              </select>
            </div>
          </div>

          {/* Advanced filters row — gigs only */}
          {activeView === "gigs" && (
            <div className="flex flex-wrap gap-3">
              <div className="flex items-center gap-1.5">
                <span className="whitespace-nowrap text-[0.75rem] font-medium text-ink-500 dark:text-ink-400">Price ₹</span>
                <input
                  type="number"
                  min="0"
                  placeholder="Min"
                  value={minPrice}
                  onChange={(e) => setMinPrice(e.target.value)}
                  className="input-field h-9 w-24 px-2.5 text-[0.8125rem]"
                  id="min-price-filter"
                  aria-label="Minimum price filter"
                />
                <span className="text-[0.875rem] text-ink-500 dark:text-ink-400">–</span>
                <input
                  type="number"
                  min="0"
                  placeholder="Max"
                  value={maxPrice}
                  onChange={(e) => setMaxPrice(e.target.value)}
                  className="input-field h-9 w-24 px-2.5 text-[0.8125rem]"
                  id="max-price-filter"
                  aria-label="Maximum price filter"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-[0.75rem] font-medium text-ink-500 dark:text-ink-400">Min rating</span>
                <select
                  value={minRating}
                  onChange={(e) => setMinRating(e.target.value)}
                  className="input-field h-9 w-28 px-2.5 text-[0.8125rem]"
                  id="rating-filter"
                  aria-label="Minimum rating filter"
                >
                  <option value="">Any</option>
                  <option value="3">3★ +</option>
                  <option value="4">4★ +</option>
                  <option value="4.5">4.5★ +</option>
                </select>
              </div>
              {hasActiveFilters && (
                <button
                  onClick={clearAllFilters}
                  className="btn-ghost btn-sm gap-1 text-[0.75rem]"
                >
                  <X className="w-3.5 h-3.5" /> Clear all
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Results count */}
      {searchResults.length > 0 && (
        <div className="flex items-center justify-between px-1">
          <p className="text-[0.8125rem] text-ink-500 dark:text-ink-400">
            <span className="font-medium text-ink-800 dark:text-ink-200">
              {searchResults.length}{paginationStatus === "CanLoadMore" ? "+" : ""}
            </span>{" "}{activeView === "gigs" ? "services" : "projects"}
            {debouncedSearch && <span> for “<span className="text-ink-800 dark:text-ink-200">{debouncedSearch}</span>”</span>}
          </p>
          {hasActiveFilters && activeView !== "gigs" && (
            <button onClick={clearAllFilters} className="flex items-center gap-1 text-[0.75rem] font-medium text-ink-500 transition-colors hover:text-ink-900 dark:text-ink-400 dark:hover:text-ink-100">
              <X className="w-3 h-3" /> Clear filter
            </button>
          )}
        </div>
      )}

      {/* Results Grid */}
      {isLoading ? (
        <LoadingState variant="cards" rows={6} message="" />
      ) : paginationStatus === "Exhausted" && searchResults.length === 0 ? (
        <div className="empty-state">
          <div className="empty-state-icon">
            {activeView === "gigs" ? <Briefcase className="h-5 w-5" strokeWidth={1.75} /> : <ClipboardList className="h-5 w-5" strokeWidth={1.75} />}
          </div>
          <h3 className="text-[0.9375rem] font-semibold text-ink-900 dark:text-ink-50">
            {searchTerm || hasActiveFilters
              ? "No results found"
              : `No ${activeView === "gigs" ? "services" : "projects"} yet`}
          </h3>
          <p className="section-note mt-1 max-w-xs">
            {searchTerm || selectedCategory
              ? "Try different keywords or clear your filters."
              : activeView === "gigs" ? "Be the first to list a service." : "Post a project to get proposals."}
          </p>
          {(searchTerm || hasActiveFilters) && (
            <button onClick={clearAllFilters} className="btn-secondary btn-sm mt-4">
              Clear all filters
            </button>
          )}
        </div>
      ) : (
        <>
          {searchResults.length > 0 && (
            <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-5">
              {searchResults.map((item: any) => (
                <div key={item._id} className="card-hover flex min-w-0 flex-col p-5">
                  {activeView === "gigs" ? <GigCard gig={item} onViewProfile={onViewProfile} /> : <ProjectCard project={item} />}
                </div>
              ))}
            </div>
          )}
          {paginationStatus === "CanLoadMore" && (
            <div className="flex justify-center mt-6">
              <button onClick={() => loadMore(20)} className="btn-secondary">
                Load more
              </button>
            </div>
          )}
          {paginationStatus === "LoadingMore" && (
            <div className="flex justify-center mt-6">
              <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-ink-500" />
            </div>
          )}
        </>
      )}
    </div>
  );
}

function GigCard({ gig, onViewProfile }: { gig: any; onViewProfile?: (userId: Id<"users">) => void }) {
  const navigate = useNavigate();
  return (
    <>
      <div className="mb-4 flex items-center gap-2.5">
        <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-ink-900 font-display text-[13px] text-[#F7F5EF] dark:bg-ink-50 dark:text-ink-900">
          {gig.freelancer?.firstName?.[0] || "F"}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[0.8125rem] font-semibold text-ink-900 dark:text-ink-50">
            {gig.freelancer ? `${gig.freelancer.firstName} ${gig.freelancer.lastName}` : "Freelancer"}
          </p>
          {gig.freelancer?.collegeName && (
            <p className="flex items-center gap-1 truncate text-xs text-ink-500 dark:text-ink-400">
              <GraduationCap className="h-3 w-3 flex-shrink-0" strokeWidth={1.75} />
              {gig.freelancer.collegeName}
            </p>
          )}
        </div>
        {gig.freelancer?.isVerified && <span className="badge-success shrink-0">Verified</span>}
      </div>

      <h3 className="mb-2 line-clamp-2 break-words text-[0.9375rem] font-semibold leading-snug text-ink-900 transition-colors group-hover:text-accent dark:text-ink-50">{gig.title}</h3>
      <p className="mb-3 line-clamp-2 break-words text-[0.8125rem] leading-relaxed text-ink-500 dark:text-ink-400">{sanitizeText(gig.description)}</p>

      <div className="mb-4 flex flex-wrap gap-1.5">
        {gig.tags?.slice(0, 2).map((tag: string) => <span key={tag} className="badge-primary">{tag}</span>)}
        {gig.category && <span className="badge-neutral">{gig.category}</span>}
      </div>

      <div className="mt-auto">
        <div className="mb-3 flex items-center justify-between border-t border-ink-200 pt-3 dark:border-dark-border">
          <div>
            <p className="font-mono text-xs uppercase tracking-[0.12em] text-ink-500 dark:text-ink-400">Starting at</p>
            <p className="text-[1.125rem] font-semibold text-ink-900 dark:text-ink-50">₹{gig.basePrice.toLocaleString("en-IN")}</p>
          </div>
          <div className="text-right">
            <div className="flex items-center justify-end gap-1">
              <Star className="h-3.5 w-3.5 fill-current text-yellow-500" />
              <span className="text-[0.8125rem] font-medium text-ink-800 dark:text-ink-200">{gig.averageRating ? gig.averageRating.toFixed(1) : "New"}</span>
            </div>
            <p className="text-xs text-ink-500 dark:text-ink-400">{gig.deliveryTime}d delivery</p>
          </div>
        </div>
        <button
          onClick={() => onViewProfile ? onViewProfile(gig.freelancerId) : navigate(`/profile/${gig.freelancerId}`)}
          className="btn-primary w-full"
          aria-label={`View details for ${gig.title}`}
        >
          View Details
        </button>
      </div>
    </>
  );
}

function ProjectCard({ project }: { project: any }) {
  const postedDate = project._creationTime ? new Date(project._creationTime) : new Date();
  const hoursAgo = Math.floor((Date.now() - postedDate.getTime()) / (1000 * 60 * 60));
  const daysAgo = Math.floor(hoursAgo / 24);

  return (
    <>
      <div className="mb-3 flex items-start justify-between gap-2">
        <h3 className="min-w-0 flex-1 line-clamp-2 break-words text-[0.9375rem] font-semibold leading-snug text-ink-900 transition-colors group-hover:text-accent dark:text-ink-50">{project.title}</h3>
        {hoursAgo <= 24 && <span className="badge-success shrink-0">New</span>}
      </div>

      <p className="mb-3 line-clamp-2 text-[0.8125rem] leading-relaxed text-ink-500 dark:text-ink-400">{sanitizeText(project.description)}</p>

      <div className="mb-4 flex flex-wrap gap-1.5">
        {project.skills?.slice(0, 3).map((skill: string) => <span key={skill} className="badge-primary">{skill}</span>)}
        {project.skills?.length > 3 && <span className="text-xs text-ink-500 dark:text-ink-400">+{project.skills.length - 3}</span>}
      </div>

      <div className="mt-auto">
        <div className="mb-3 flex items-center justify-between border-t border-ink-200 pt-3 text-xs text-ink-500 dark:border-dark-border dark:text-ink-400">
          <span className="flex items-center gap-1">
            <Clock className="h-3 w-3" strokeWidth={1.75} />
            {hoursAgo <= 1 ? "Just posted" : hoursAgo < 24 ? `${hoursAgo}h ago` : `${daysAgo}d ago`}
          </span>
          <span className="flex items-center gap-1 font-medium text-[var(--success-fg)]">
            <CheckCircle2 className="h-3 w-3" strokeWidth={1.75} />
            Verified
          </span>
        </div>
        <Link to={`/projects/${project._id}`} className="btn-primary w-full gap-1" aria-label={`View details for ${project.title}`}>
          View details <ArrowRight className="h-4 w-4" strokeWidth={1.75} />
        </Link>
      </div>
    </>
  );
}
