import * as React from "react";
import { BarChart3, FileText, PanelLeftClose, PanelLeftOpen, ShieldCheck, Sparkles } from "lucide-react";
import { Link, NavLink, Outlet, useLocation, useOutletContext } from "react-router";
import { cn } from "@/lib/utils";
import { readStored, writeStored } from "@/lib/storage";
import type { ProtectedLayoutContext } from "../common/ProtectedLayout";
import { JobBoardProvider } from "../jobs/JobBoardContext";
import { JobSidebar } from "../jobs/JobSidebar";
import { UserMenu } from "./UserMenu";
import { socket } from "../../pages/resumes/socket";
import { saveResumeFile, takeAutoSave } from "../../utils/saveResumeFile";

const COLLAPSED_KEY = "appShell.sidebarCollapsed";

function NavItem({ to, icon: Icon, label, end }: { to: string; icon: React.ElementType; label: string; end?: boolean }) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        cn(
          "relative inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-sm font-medium transition-all",
          isActive
            ? "bg-card text-foreground shadow-sm ring-1 ring-border"
            : "text-muted-foreground hover:bg-card/60 hover:text-foreground",
        )
      }
    >
      <Icon className="h-4 w-4" />
      <span className="hidden sm:inline">{label}</span>
    </NavLink>
  );
}

/**
 * Two-pane layout for signed-in users: the remote job board on the left and the
 * resume app on the right. Below `lg` the board becomes a slide-over drawer.
 */
const AppShell: React.FC = () => {
  const context = useOutletContext<ProtectedLayoutContext>();
  const { user } = context;
  const location = useLocation();
  const [collapsed, setCollapsed] = React.useState(() => readStored(COLLAPSED_KEY, false));
  const [drawerOpen, setDrawerOpen] = React.useState(false);

  React.useEffect(() => writeStored(COLLAPSED_KEY, collapsed), [collapsed]);
  React.useEffect(() => {
    socket.connect();
    return () => {
      socket.disconnect();
    };
  }, []);
  // Resumes this browser started are saved by themselves when they finish,
  // whichever page is open (one app tab saves; see takeAutoSave).
  React.useEffect(() => {
    const onDone = ({ id }: { id: string }) => {
      void takeAutoSave(String(id)).then((mine) => {
        if (mine) void saveResumeFile(String(id), "resume", { auto: true }).catch(() => undefined);
      });
    };
    socket.on("generate:done", onDone);
    return () => {
      socket.off("generate:done", onDone);
    };
  }, []);
  React.useEffect(() => setDrawerOpen(false), [location.pathname]);

  const toggleBoard = () => {
    if (window.matchMedia("(min-width: 1024px)").matches) setCollapsed((c) => !c);
    else setDrawerOpen((o) => !o);
  };

  return (
    <JobBoardProvider>
      <div className="flex h-screen w-full overflow-hidden text-foreground">
        {/* Desktop sidebar */}
        <aside
          className={cn(
            "hidden h-full shrink-0 border-r border-border bg-card/80 backdrop-blur-xl lg:block",
            collapsed ? "lg:hidden" : "w-[360px] xl:w-[380px]",
          )}
          aria-label="Remote job board"
        >
          <JobSidebar accountId={user._id} />
        </aside>

        {/* Mobile drawer */}
        {drawerOpen ? (
          <div className="fixed inset-0 z-40 lg:hidden">
            <button type="button" aria-label="Close job board" className="absolute inset-0 bg-black/50" onClick={() => setDrawerOpen(false)} />
            <aside className="absolute inset-y-0 left-0 flex w-[88vw] max-w-[380px] flex-col border-r border-border shadow-xl" aria-label="Remote job board">
              <JobSidebar accountId={user._id} onNavigate={() => setDrawerOpen(false)} onClose={() => setDrawerOpen(false)} />
            </aside>
          </div>
        ) : null}

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="relative z-20 flex h-14 shrink-0 items-center gap-2 border-b border-border bg-card/70 px-3 backdrop-blur-xl">
            <button
              type="button"
              onClick={toggleBoard}
              title={collapsed ? "Show job board" : "Hide job board"}
              aria-label="Toggle job board"
              className="rounded-md p-2 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
            </button>
            <Link to="/resumes" className="mr-1 hidden items-center gap-2 sm:flex" aria-label="Rolefit home">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-primary to-orange-400 text-primary-foreground shadow-md shadow-primary/30">
                <Sparkles className="h-4 w-4" />
              </span>
              <span className="text-sm font-bold tracking-tight">Rolefit</span>
            </Link>
            <nav className="flex items-center gap-1 rounded-full bg-muted/70 p-1" aria-label="Main">
              <NavItem to="/resumes" icon={FileText} label="Resumes" end />
              <NavItem to="/overview" icon={BarChart3} label="Overview" />
              {user.isSuperAdmin ? <NavItem to="/admin/overview" icon={ShieldCheck} label="All users" /> : null}
            </nav>
            <div className="ml-auto">
              <UserMenu user={user} />
            </div>
          </header>
          <main className="min-h-0 flex-1 overflow-y-auto p-4 lg:p-5">
            <Outlet context={context} />
          </main>
        </div>
      </div>
    </JobBoardProvider>
  );
};

export default AppShell;
