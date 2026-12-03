import { useQuery, useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import { useState } from "react";
import { toast } from "sonner";
import {
  Award, Shield, TrendingUp, Copy, ExternalLink,
  Eye, EyeOff, ToggleLeft, ToggleRight
} from "lucide-react";

// ── XP ring (owner view, larger) ─────────────────────────────────────────────
function XpRingLarge({ percent, level }: { percent: number; level: number }) {
  const r = 52;
  const circ = 2 * Math.PI * r;
  const dash = (percent / 100) * circ;
  return (
    <div className="relative w-36 h-36">
      <svg className="absolute inset-0 w-full h-full -rotate-90" viewBox="0 0 120 120">
        <circle cx="60" cy="60" r={r} fill="none" stroke="var(--color-line)" strokeWidth="6" />
        <circle
          cx="60" cy="60" r={r} fill="none"
          stroke="var(--color-accent)" strokeWidth="6"
          strokeDasharray={`${dash} ${circ}`}
          strokeLinecap="round"
          className="transition-all duration-700"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-2xl font-bold text-ink-900 dark:text-ink-50">{level}</span>
        <span className="text-xs text-ink-500 dark:text-ink-400 font-medium">LEVEL</span>
      </div>
    </div>
  );
}

const BADGE_NEUTRAL =
  "bg-ink-50 border-ink-200 text-ink-800 dark:bg-dark-surface-2 dark:border-dark-border dark:text-ink-200";

const BADGE_META: Record<string, { label: string; icon: string; color: string; desc: string }> = {
  first_project:        { label: "First Project",    icon: "🚀", color: BADGE_NEUTRAL, desc: "Complete 1 project" },
  ten_projects:         { label: "10 Projects",      icon: "🔟", color: BADGE_NEUTRAL, desc: "Complete 10 projects" },
  fifty_projects:       { label: "50 Projects",      icon: "💎", color: BADGE_NEUTRAL, desc: "Complete 50 projects" },
  top_rated:            { label: "Top Rated",        icon: "⭐", color: BADGE_NEUTRAL, desc: "4.8+ avg, 5+ projects" },
  on_time_streak:       { label: "On-Time Streak",   icon: "⚡", color: BADGE_NEUTRAL, desc: "100% on-time, 5+ projects" },
  rising_talent:        { label: "Rising Talent",    icon: "📈", color: BADGE_NEUTRAL, desc: "4.5+ avg, 3+ projects" },
  repeat_client_magnet: { label: "Client Magnet",    icon: "🧲", color: BADGE_NEUTRAL, desc: "3+ repeat clients" },
  elite_freelancer:     { label: "Elite",            icon: "👑", color: BADGE_NEUTRAL, desc: "50+ projects, 4.7+ avg" },
};

const TIER_COLORS: Record<string, string> = {
  Newcomer:        "text-ink-600 bg-ink-50 border-ink-200 dark:text-ink-300 dark:bg-dark-surface-2 dark:border-dark-border",
  "Rising Talent": "text-ink-700 bg-ink-100 border-ink-200 dark:text-ink-200 dark:bg-dark-surface-2 dark:border-dark-border",
  Pro:             "text-ink-700 bg-ink-100 border-ink-200 dark:text-ink-200 dark:bg-dark-surface-2 dark:border-dark-border",
  Expert:          "text-[var(--warning-fg)] bg-[var(--warning-bg)] border-[var(--warning-bd)]",
  Elite:           "text-white bg-accent border-transparent",
};

const XP_SOURCES = [
  { type: "project_completed",  label: "Project Completed",  xp: 100, note: "Verified platform orders only" },
  { type: "five_star_review",   label: "5-Star Review",      xp: 50,  note: "Client gives 5 stars" },
  { type: "on_time_delivery",   label: "On-Time Delivery",   xp: 25,  note: "Submitted before deadline" },
  { type: "repeat_client",      label: "Repeat Client",      xp: 30,  note: "Same client hires again" },
  { type: "profile_completed",  label: "Profile Complete",   xp: 50,  note: "One-time bonus" },
];

export function ProfileProgressionTab() {
  const data = useQuery(api.progression.getMyProgression);
  const updateSettings = useMutation(api.progression.updatePublicProfileSettings);
  const [copiedSlug, setCopiedSlug] = useState(false);
  const [saving, setSaving] = useState(false);

  if (!data) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="w-8 h-8 border-2 border-ink-400 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  const { profile, levelData, badges, lockedBadges, skills, publicSlug, isPublicProfile, privacySettings } = data;
  const tier = profile.tier ?? "Newcomer";
  const profileUrl = publicSlug ? `${window.location.origin}/u/${publicSlug}` : null;

  const handleTogglePublic = async () => {
    setSaving(true);
    try {
      await updateSettings({ isPublicProfile: !isPublicProfile });
      toast.success(isPublicProfile ? "Profile set to private" : "Public profile enabled!");
    } catch (e: any) { toast.error(e.message); }
    finally { setSaving(false); }
  };

  const handlePrivacy = async (field: "showEarnings" | "anonymizeClients", val: boolean) => {
    try {
      await updateSettings({ privacySettings: { ...privacySettings, [field]: val } });
      toast.success("Privacy settings updated");
    } catch (e: any) { toast.error(e.message); }
  };

  const copyUrl = () => {
    if (!profileUrl) return;
    navigator.clipboard.writeText(profileUrl);
    setCopiedSlug(true);
    setTimeout(() => setCopiedSlug(false), 2000);
  };

  return (
    <div className="space-y-6 max-w-3xl">

      {/* ── Level & XP Card ── */}
      <div className="bg-ink-50 dark:bg-dark-surface-2 rounded-lg p-6 border border-ink-200 dark:border-dark-border">
        <div className="flex flex-col sm:flex-row items-center gap-6">
          <XpRingLarge percent={levelData.progressPercent} level={levelData.level} />
          <div className="flex-1 text-center sm:text-left">
            <div className="flex items-center justify-center sm:justify-start gap-2 mb-2">
              <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[0.75rem] font-medium ${TIER_COLORS[tier]}`}>
                <Award className="w-3.5 h-3.5" /> {tier}
              </span>
            </div>
            <p className="mb-1 font-display text-[1.75rem] leading-tight text-ink-900 dark:text-ink-50">
              {levelData.totalXp.toLocaleString()} <span className="text-[0.8125rem] font-normal text-ink-500 dark:text-ink-400">total XP</span>
            </p>
            <div className="flex items-center gap-2 mb-1">
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-ink-200 dark:bg-dark-border">
                <div
                  className="h-1.5 rounded-full bg-ink-900 transition-all duration-700 dark:bg-ink-100"
                  style={{ width: `${levelData.progressPercent}%` }}
                />
              </div>
              <span className="text-xs text-ink-500 dark:text-ink-400 shrink-0">
                {levelData.xpForCurrentLevel}/{levelData.xpForNextLevel} XP
              </span>
            </div>
            <p className="text-xs text-ink-500 dark:text-ink-400">{levelData.xpForNextLevel - levelData.xpForCurrentLevel} XP to Level {levelData.level + 1}</p>
          </div>
        </div>

        {/* XP source breakdown */}
        <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-2">
          {XP_SOURCES.map((s) => (
            <div key={s.type} className="flex items-center justify-between rounded-md border border-ink-200 px-3 py-2 dark:border-dark-border">
              <div>
                <p className="text-[0.75rem] font-medium text-ink-700 dark:text-ink-200">{s.label}</p>
                <p className="text-xs text-ink-500 dark:text-ink-400">{s.note}</p>
              </div>
              <span className="text-sm font-bold text-ink-700 dark:text-ink-200">+{s.xp}</span>
            </div>
          ))}
        </div>
      </div>

      {/* ── Skills ── */}
      <div className="card p-6">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mb-4">
          <h3 className="section-title">Verified skills</h3>
          <span className="text-xs text-ink-500 dark:text-ink-400 flex items-center gap-1">
            <Shield className="w-3 h-3 text-[var(--success-fg)]" /> = Earned from platform work
          </span>
        </div>
        {skills.length === 0 ? (
          <p className="text-sm text-ink-500 dark:text-ink-400 italic">Complete projects to build your verified skill profile.</p>
        ) : (
          <div className="space-y-3">
            {skills.map((s: any) => (
              <div key={s._id} className="flex items-center gap-3">
                <div className="flex-1">
                  <div className="flex items-center gap-2 mb-1">
                    <span className="text-sm font-medium text-ink-800 dark:text-ink-100 capitalize">{s.skillName}</span>
                    {s.isVerified && (
                      <span className="flex items-center gap-0.5 text-xs text-[var(--success-fg)] font-semibold">
                        <Shield className="w-3 h-3" /> Verified
                      </span>
                    )}
                    <span className="text-xs text-ink-500 dark:text-ink-400">({s.verifiedProjectCount} projects)</span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-ink-200 dark:bg-dark-border">
                    <div
                      className="h-1.5 rounded-full bg-[var(--color-accent)] transition-all duration-700"
                      style={{ width: `${s.proficiencyScore}%` }}
                    />
                  </div>
                </div>
                <span className="text-xs text-ink-500 dark:text-ink-400 w-6 text-right">{s.proficiencyScore}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* ── Badges ── */}
      <div className="card p-6">
        <h3 className="section-title mb-4 flex items-center gap-2">
          <Award className="h-4 w-4 text-ink-500 dark:text-ink-300" /> Achievements
        </h3>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {/* Earned */}
          {badges.map((b: any) => {
            const meta = BADGE_META[b.badgeType];
            return (
              <div key={b._id} className={`rounded-md p-3 border text-center ${meta?.color}`}>
                <div className="text-2xl mb-1">{meta?.icon}</div>
                <p className="font-semibold text-xs">{meta?.label}</p>
                <p className="text-xs opacity-70 mt-0.5">{new Date(b.earnedAt).toLocaleDateString()}</p>
              </div>
            );
          })}
          {/* Locked */}
          {(lockedBadges || []).map((type: string) => {
            const meta = BADGE_META[type];
            return (
              <div key={type} className="rounded-md border border-dashed border-ink-200 bg-ink-50 p-3 text-center dark:border-dark-border dark:bg-dark-surface-2">
                <div className="mb-1 text-2xl opacity-40 grayscale">{meta?.icon}</div>
                <p className="text-[0.6875rem] font-semibold text-ink-600 dark:text-ink-300">{meta?.label}</p>
                <p className="mt-0.5 text-xs text-ink-500 dark:text-ink-400">{meta?.desc}</p>
              </div>
            );
          })}
        </div>
      </div>

      {/* ── Public Profile Settings ── */}
      <div className="card p-6">
        <h3 className="section-title mb-4 flex items-center gap-2">
          <TrendingUp className="h-4 w-4 text-ink-500 dark:text-ink-300" /> Public profile
        </h3>

        {/* Enable toggle */}
        <div className="mb-4 flex items-center justify-between rounded-md border border-ink-200 bg-ink-50 p-4 dark:border-dark-border dark:bg-dark-surface-2">
          <div>
            <p className="text-[0.8125rem] font-medium text-ink-900 dark:text-ink-100">Enable public profile</p>
            <p className="mt-0.5 text-[0.6875rem] text-ink-500 dark:text-ink-400">Recruiters can find you via a shareable link</p>
          </div>
          <button onClick={handleTogglePublic} disabled={saving} className="transition-colors" aria-label={isPublicProfile ? "Disable public profile" : "Enable public profile"}>
            {isPublicProfile
              ? <ToggleRight className="w-8 h-8 text-[var(--color-accent)]" />
              : <ToggleLeft className="w-8 h-8 text-ink-500 dark:text-ink-400" />}
          </button>
        </div>

        {/* Profile URL */}
        {isPublicProfile && profileUrl && (
          <div className="flex items-center gap-2 p-3 bg-ink-100 dark:bg-dark-surface-2 rounded-md border border-ink-200 dark:border-dark-border mb-4">
            <span className="text-xs text-ink-600 dark:text-ink-300 flex-1 truncate font-mono">{profileUrl}</span>
            <button onClick={copyUrl} className="text-ink-600 dark:text-ink-300 hover:text-ink-900 dark:hover:text-ink-100 transition-colors shrink-0" title="Copy">
              <Copy className="w-4 h-4" />
            </button>
            <a href={profileUrl} target="_blank" rel="noopener noreferrer" className="text-ink-600 dark:text-ink-300 hover:text-ink-900 dark:hover:text-ink-100 shrink-0">
              <ExternalLink className="w-4 h-4" />
            </a>
            {copiedSlug && <span className="text-xs text-[var(--success-fg)] font-semibold">Copied!</span>}
          </div>
        )}

        {/* Privacy toggles */}
        <div className="space-y-3">
          {[
            { field: "showEarnings" as const,      label: "Show Earnings",       desc: "Display total earnings on public profile", icon: <Eye className="w-4 h-4" /> },
            { field: "anonymizeClients" as const,  label: "Anonymize Clients",   desc: "Hide client names on public profile",      icon: <EyeOff className="w-4 h-4" /> },
          ].map((setting) => (
            <div key={setting.field} className="flex items-center justify-between gap-3 p-3 rounded-md border border-ink-200 dark:border-dark-border">
              <div className="flex min-w-0 items-center gap-2">
                <span className="text-ink-500 dark:text-ink-400">{setting.icon}</span>
                <div className="min-w-0">
                  <p className="text-sm font-medium text-ink-800 dark:text-ink-100">{setting.label}</p>
                  <p className="text-xs text-ink-500 dark:text-ink-400">{setting.desc}</p>
                </div>
              </div>
              <button
                onClick={() => handlePrivacy(setting.field, !privacySettings[setting.field])}
                className="shrink-0 transition-colors"
                aria-label={privacySettings[setting.field] ? `Disable ${setting.label}` : `Enable ${setting.label}`}
              >
                {privacySettings[setting.field]
                  ? <ToggleRight className="w-8 h-8 text-[var(--color-accent)]" />
                  : <ToggleLeft className="w-8 h-8 text-ink-500 dark:text-ink-400" />}
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
