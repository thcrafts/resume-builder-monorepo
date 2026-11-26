import * as React from "react";
import { Navigate, Outlet } from "react-router";
import { Sparkles } from "lucide-react";
import { useAuth } from "./AuthContext";

const NonPrivateLayout: React.FC = () => {
  const { token } = useAuth();
  return token ? (
    <Navigate to="/resumes" replace />
  ) : (
    <div className="relative flex min-h-screen w-full flex-col items-center justify-center gap-6 overflow-hidden p-4 text-foreground">
      {/* Brand backdrop: two soft glows and a faint grid. */}
      <div aria-hidden className="pointer-events-none absolute left-1/2 top-[18%] h-[28rem] w-[28rem] -translate-x-1/2 rounded-full bg-primary/30 blur-[120px]" />
      <div aria-hidden className="pointer-events-none absolute bottom-[-10rem] right-[-6rem] h-[24rem] w-[24rem] rounded-full bg-sky-500/20 blur-[110px]" />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-[0.35] [background-image:linear-gradient(var(--border)_1px,transparent_1px),linear-gradient(90deg,var(--border)_1px,transparent_1px)] [background-size:44px_44px] [mask-image:radial-gradient(ellipse_at_center,black_20%,transparent_70%)]"
      />
      <div className="relative flex items-center gap-2.5">
        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-primary to-orange-400 text-primary-foreground shadow-lg shadow-primary/40">
          <Sparkles className="h-5 w-5" />
        </span>
        <span className="text-lg font-bold tracking-tight">Resume Builder</span>
      </div>
      <div className="relative flex w-full justify-center">
        <Outlet />
      </div>
      <p className="relative max-w-sm text-center text-xs text-muted-foreground">
        Tailored resumes for remote jobs — pick a posting, generate, apply.
      </p>
    </div>
  );
};

export default NonPrivateLayout;
