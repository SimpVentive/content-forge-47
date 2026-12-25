import { useEffect, useState, type ReactNode } from "react";
import { NavLink, useNavigate } from "react-router-dom";
import {
  LayoutDashboard,
  PlusCircle,
  Clapperboard,
  Library,
  UserRound,
  Images,
  FileCode2,
  ShieldCheck,
  HelpCircle,
  LogOut,
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { canEditScormPackages, fetchTeamRole } from "@/lib/scormEditAccess";

type NavItem = { to: string; label: string; icon: typeof LayoutDashboard; testId: string };

// Insights & analytics is intentionally left out until it has real data behind it.
const MAIN_ITEMS: NavItem[] = [
  { to: "/dashboard", label: "Overview", icon: LayoutDashboard, testId: "nav-overview" },
  { to: "/new-course", label: "Create a course", icon: PlusCircle, testId: "nav-create" },
  { to: "/studio", label: "Production studio", icon: Clapperboard, testId: "nav-production" },
  { to: "/library", label: "Course library", icon: Library, testId: "nav-library" },
  { to: "/trainers", label: "Custom trainers", icon: UserRound, testId: "nav-trainers" },
  { to: "/assets", label: "Asset library", icon: Images, testId: "nav-assets" },
];

const linkClass = ({ isActive }: { isActive: boolean }) =>
  `flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
    isActive ? "bg-[#24344f] text-white" : "text-[#b7c5d9] hover:bg-[#24344f] hover:text-white"
  }`;

export const AppShell = ({ children }: { children: ReactNode }) => {
  const navigate = useNavigate();
  const { user, profile, isAdmin, signOut } = useAuth();
  const [teamRole, setTeamRole] = useState<string | null>(null);
  const canEditScorm = canEditScormPackages(profile?.role, teamRole);

  useEffect(() => {
    if (!user?.id) { setTeamRole(null); return; }
    let cancelled = false;
    fetchTeamRole(user.id).then((role) => { if (!cancelled) setTeamRole(role); }).catch(() => { if (!cancelled) setTeamRole(null); });
    return () => { cancelled = true; };
  }, [user?.id]);

  const handleSignOut = async () => {
    await signOut();
    navigate("/");
  };

  const displayName = profile?.full_name || profile?.email || user?.email || "";

  return (
    <div className="min-h-screen bg-[#f5f7fb]" data-testid="app-shell">
      <aside className="fixed inset-y-0 left-0 z-30 flex w-60 flex-col bg-[#111d31] px-4 py-6 text-[#dbe5f4]">
        <div className="flex items-center gap-2.5 px-2.5 text-xl font-extrabold tracking-tight text-white">
          <span className="flex h-8 w-8 items-center justify-center rounded-[9px] bg-gradient-to-br from-[#f2bd55] to-[#d98b1c] text-sm font-black text-[#18243a]">CF</span>
          ContentForge
        </div>

        <nav className="mt-8 grid gap-1.5" aria-label="Main">
          {MAIN_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink key={item.to} to={item.to} data-testid={item.testId} className={linkClass}>
                <Icon className="h-4 w-4 shrink-0" />
                {item.label}
              </NavLink>
            );
          })}
        </nav>

        <div className="mt-6 grid gap-1.5 border-t border-[#2b3a52] pt-4">
          {canEditScorm && (
            <NavLink to="/scorm-editor" data-testid="nav-edit-scorm" className={linkClass}>
              <FileCode2 className="h-4 w-4 shrink-0" /> Edit SCORM
            </NavLink>
          )}
          {isAdmin && (
            <NavLink to="/admin" data-testid="nav-admin" className={linkClass}>
              <ShieldCheck className="h-4 w-4 shrink-0" /> Admin
            </NavLink>
          )}
          <NavLink to="/help" data-testid="nav-help" className={linkClass}>
            <HelpCircle className="h-4 w-4 shrink-0" /> Help
          </NavLink>
        </div>

        <div className="mt-auto border-t border-[#2b3a52] px-2.5 pt-4 text-xs text-[#9eacc0]">
          <div className="truncate text-[13px] text-white" title={displayName}>{displayName}</div>
          <button
            type="button"
            onClick={handleSignOut}
            data-testid="signout-btn"
            className="mt-2 flex items-center gap-2 text-[#9eacc0] hover:text-white"
          >
            <LogOut className="h-3.5 w-3.5" /> Sign out
          </button>
        </div>
      </aside>

      <main className="ml-60 min-w-0">{children}</main>
    </div>
  );
};

export default AppShell;
