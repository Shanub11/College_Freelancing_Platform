import { useState, useEffect, useRef } from "react";
import { useQuery } from "convex/react";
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

export function GigBrowser({ userType, onViewProfile, hideHeader }: GigBrowserProps) {
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("");
  const [minPrice, setMinPrice] = useState("");
  const [maxPrice, setMaxPrice] = useState("");
  const [minRating, setMinRating] = useState(""); // "" | "3" | "4" | "4.5"
  const debouncedSearch = useDebounce(searchTerm, 300);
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

  // searchGigs was removed — getGigs supports full-text search via its `search` arg.
  const results = useQuery(
    activeView === "gigs"
      ? api.gigs.getGigs
      : debouncedSearch
        ? api.projects.searchProjects
        : api.projects.getProjects,
    activeView === "gigs"
      ? {
        ...(debouncedSearch ? { search: debouncedSearch } : { limit: 20 }),
        category: selectedCategory || undefined,
      }
      : debouncedSearch
        ? { searchTerm: debouncedSearch, category: selectedCategory || undefined }
        : { limit: 20, category: selectedCategory || undefined }
  );

  const searchResults = (results || []).filter((item: any) => {
    if (activeView === "gigs") {
      const price = item.basePrice ?? 0;
      const rating = item.averageRating ?? 0;
      if (minPrice !== "" && price < Number(minPrice)) return false;
      if (maxPrice !== "" && price > Number(maxPrice)) return false;
      if (minRating !== "" && rating < Number(minRating)) return false;
    }
    return true;
  });
  const isLoading = results === undefined;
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
        <div className="space-y-1">
          <h1 className="font-display text-[2rem] md:text-[2.5rem] leading-[1.08] text-gray-900 dark:text-white">
            {userType === "freelancer" ? "Browse Projects" : "Browse Services"}
          </h1>
          <p className="text-gray-500 dark:text-gray-400">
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
              <div className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 dark:text-gray-500">
                <Search className="w-4 h-4" />
              </div>
              <input
                type="text"
                placeholder={`Search ${activeView === "gigs" ? "services" : "projects"}...`}
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="input-field !pl-10 !py-3"
                id="gig-search"
                aria-label={`Search ${activeView}`}
              />
              {searchTerm && searchTerm !== debouncedSearch && (
                <div className="absolute right-3.5 top-1/2 -translate-y-1/2">
                  <div className="w-4 h-4 border-2 border-primary-400 border-t-transparent rounded-full animate-spin" />
                </div>
              )}
            </div>
            <div className="md:w-56">
              <select
                value={selectedCategory}
                onChange={(e) => setSelectedCategory(e.target.value)}
                className="input-field !py-3"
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
                <span className="text-xs font-semibold text-gray-500 dark:text-gray-400 whitespace-nowrap">Price ₹</span>
                <input
                  type="number"
                  min="0"
                  placeholder="Min"
                  value={minPrice}
                  onChange={(e) => setMinPrice(e.target.value)}
                  className="input-field !py-2 !px-3 w-24 text-sm"
                  id="min-price-filter"
                  aria-label="Minimum price filter"
                />
                <span className="text-gray-400 text-sm">–</span>
                <input
                  type="number"
                  min="0"
                  placeholder="Max"
                  value={maxPrice}
                  onChange={(e) => setMaxPrice(e.target.value)}
                  className="input-field !py-2 !px-3 w-24 text-sm"
                  id="max-price-filter"
                  aria-label="Maximum price filter"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-semibold text-gray-500 dark:text-gray-400">Min Rating</span>
                <select
                  value={minRating}
                  onChange={(e) => setMinRating(e.target.value)}
                  className="input-field !py-2 !px-3 text-sm w-28"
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
                  className="flex items-center gap-1 text-xs font-semibold text-primary-600 dark:text-primary-400 hover:text-primary-800 transition-colors px-2 py-1.5 rounded-lg hover:bg-primary-50 dark:hover:bg-primary-900/20"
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
          <p className="text-sm text-gray-500 dark:text-gray-400">
            Showing <span className="font-semibold text-gray-800 dark:text-gray-200">{searchResults.length}</span> {activeView === "gigs" ? "services" : "projects"}
            {debouncedSearch && <span> for "<span className="text-primary-600 dark:text-primary-400">{debouncedSearch}</span>"</span>}
          </p>
          {hasActiveFilters && activeView !== "gigs" && (
            <button onClick={clearAllFilters} className="text-xs text-primary-600 dark:text-primary-400 hover:text-primary-800 flex items-center gap-1 font-semibold transition-colors">
              <X className="w-3 h-3" /> Clear filter
            </button>
          )}
        </div>
      )}

      {/* Results Grid */}
      {isLoading ? (
        <LoadingState variant="cards" rows={6} message="" />
      ) : (
        <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-5">
          {searchResults.length === 0 ? (
            <div className="col-span-full flex flex-col items-center justify-center py-20 text-center">
              <div className="w-20 h-20 bg-gray-100 dark:bg-dark-surface-2 rounded-2xl flex items-center justify-center mb-4 shadow-sm border border-gray-100 dark:border-dark-border">
                {activeView === "gigs" ? <Briefcase className="w-10 h-10 text-gray-400 dark:text-gray-500" /> : <ClipboardList className="w-10 h-10 text-gray-400 dark:text-gray-500" />}
              </div>
              <h3 className="text-lg font-bold text-gray-900 dark:text-white mb-1">
                {searchTerm || hasActiveFilters
                  ? "No results found"
                  : `No ${activeView === "gigs" ? "services" : "projects"} yet`}
              </h3>
              <p className="text-gray-500 dark:text-gray-400 text-sm max-w-xs">
                {searchTerm || selectedCategory
                  ? "Try different keywords or clear your filters"
                  : activeView === "gigs" ? "Be the first to list a service!" : "Post a project to get proposals"}
              </p>
              {(searchTerm || hasActiveFilters) && (
                <button onClick={clearAllFilters} className="mt-4 btn-ghost text-primary-600 dark:text-primary-400 text-sm font-semibold">
                  Clear all filters
                </button>
              )}
            </div>
          ) : (
            searchResults.map((item: any) => (
              <div key={item._id} className="card-hover p-5 flex flex-col min-w-0">
                {activeView === "gigs" ? <GigCard gig={item} onViewProfile={onViewProfile} /> : <ProjectCard project={item} />}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}

function GigCard({ gig, onViewProfile }: { gig: any; onViewProfile?: (userId: Id<"users">) => void }) {
  const navigate = useNavigate();
  return (
    <>
      <div className="flex items-center gap-2.5 mb-4">
        <div className="w-10 h-10 rounded-full bg-ink-900 flex items-center justify-center text-[#F7F5EF] font-display text-sm flex-shrink-0">
          {gig.freelancer?.firstName?.[0] || "F"}
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-gray-900 dark:text-white truncate">
            {gig.freelancer ? `${gig.freelancer.firstName} ${gig.freelancer.lastName}` : "Freelancer"}
          </p>
          {gig.freelancer?.collegeName && (
            <p className="text-micro text-gray-500 dark:text-gray-400 truncate flex items-center gap-1">
              <GraduationCap className="w-3.5 h-3.5 text-gray-400" />
              {gig.freelancer.collegeName}
            </p>
          )}
        </div>
        {gig.freelancer?.isVerified && <span className="badge-success text-micro shrink-0 whitespace-nowrap">✓ Verified</span>}
      </div>

      <h3 className="text-base font-bold text-gray-900 dark:text-white line-clamp-2 leading-snug mb-2 break-words group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors">{gig.title}</h3>
      <p className="text-gray-500 dark:text-gray-400 text-sm leading-relaxed line-clamp-2 mb-3 break-words">{sanitizeText(gig.description)}</p>

      <div className="flex flex-wrap gap-1.5 mb-4">
        {gig.tags?.slice(0, 2).map((tag: string) => <span key={tag} className="badge-primary text-micro">{tag}</span>)}
        {gig.category && <span className="badge text-micro bg-gray-100 dark:bg-dark-surface-2 text-gray-600 dark:text-gray-300 border-gray-200 dark:border-dark-border">{gig.category}</span>}
      </div>

      <div className="mt-auto">
        <div className="flex items-center justify-between mb-3 pt-3 border-t border-gray-100 dark:border-dark-border">
          <div>
            <p className="text-micro text-gray-400 uppercase tracking-wider font-medium">Starting at</p>
            <p className="text-xl font-extrabold text-gray-900 dark:text-white">₹{gig.basePrice.toLocaleString("en-IN")}</p>
          </div>
          <div className="text-right">
            <div className="flex items-center gap-1 justify-end">
              <Star className="w-4 h-4 text-yellow-400 fill-current" />
              <span className="text-sm font-bold text-gray-800 dark:text-gray-200">{gig.averageRating ? gig.averageRating.toFixed(1) : "New"}</span>
            </div>
            <p className="text-micro text-gray-400">{gig.deliveryTime}d delivery</p>
          </div>
        </div>
        <button
          onClick={() => onViewProfile ? onViewProfile(gig.freelancerId) : navigate(`/profile/${gig.freelancerId}`)}
          className="btn-primary w-full !py-2.5 text-sm"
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
      <div className="flex items-start justify-between gap-2 mb-3">
        <h3 className="text-base font-bold text-gray-900 dark:text-white leading-snug line-clamp-2 break-words group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors flex-1 min-w-0">{project.title}</h3>
        {hoursAgo <= 24 && <span className="badge-success text-micro animate-pulse-soft">NEW</span>}
      </div>

      <p className="text-gray-500 dark:text-gray-400 text-sm leading-relaxed line-clamp-2 mb-3">{sanitizeText(project.description)}</p>

      <div className="flex flex-wrap gap-1.5 mb-4">
        {project.skills?.slice(0, 3).map((skill: string) => <span key={skill} className="badge-primary text-micro">{skill}</span>)}
        {project.skills?.length > 3 && <span className="text-micro text-gray-400">+{project.skills.length - 3}</span>}
      </div>

      <div className="mt-auto">
        <div className="flex items-center justify-between pt-3 border-t border-gray-100 dark:border-dark-border mb-3 text-micro text-gray-500 dark:text-gray-400">
          <span className="flex items-center gap-1">
            <Clock className="w-3.5 h-3.5" />
            {hoursAgo <= 1 ? "Just posted" : hoursAgo < 24 ? `${hoursAgo}h ago` : `${daysAgo}d ago`}
          </span>
          <span className="flex items-center gap-1 text-green-600 dark:text-green-400 font-semibold">
            <CheckCircle2 className="w-3.5 h-3.5" />
            Verified
          </span>
        </div>
        <Link to={`/projects/${project._id}`} className="btn-primary w-full !py-2.5 text-sm text-center flex items-center justify-center gap-1 font-semibold" aria-label={`View details for ${project.title}`}>
          View Details <ArrowRight className="w-4 h-4" />
        </Link>
      </div>
    </>
  );
}
