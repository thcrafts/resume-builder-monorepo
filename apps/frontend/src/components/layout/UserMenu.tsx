import * as React from "react";
import { useNavigate } from "react-router";
import { LogOut, Moon, Settings, Sun } from "lucide-react";
import { useAuth } from "../common/AuthContext";
import { useThemeMode } from "../common/ThemeContext";
import type { UserResponse } from "../../services/userService";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";

const itemClass = "flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-accent";

export function UserMenu({ user }: { user: UserResponse }) {
  const [open, setOpen] = React.useState(false);
  const [confirmLogout, setConfirmLogout] = React.useState(false);
  const ref = React.useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const { logout } = useAuth();
  const { mode, setMode } = useThemeMode();

  const name = user.name?.trim() ?? "";
  const displayName = name ? name.split(" ")[0] : user.email.split("@")[0];
  const initial = (name || user.email).charAt(0).toUpperCase();

  React.useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <>
      <div className="relative" ref={ref}>
        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded={open}
          className="flex items-center gap-2 rounded-md px-1.5 py-1 hover:bg-accent"
          onClick={() => setOpen((v) => !v)}
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary text-sm font-semibold text-primary-foreground">
            {initial}
          </span>
          <span className="hidden text-sm font-medium sm:inline">{displayName}</span>
        </button>
        {open ? (
          <div role="menu" className="absolute right-0 z-50 mt-2 w-48 rounded-md border border-border bg-card py-1 shadow-lg">
            <button
              type="button"
              role="menuitem"
              className={itemClass}
              onClick={() => {
                setOpen(false);
                navigate("/settings");
              }}
            >
              <Settings className="h-4 w-4" />
              Settings
            </button>
            <div className="my-1 border-t border-border" />
            <button
              type="button"
              role="menuitem"
              className={itemClass}
              onClick={() => {
                setMode(mode === "dark" ? "light" : "dark");
                setOpen(false);
              }}
            >
              {mode === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              {mode === "dark" ? "Light" : "Dark"}
            </button>
            <div className="my-1 border-t border-border" />
            <button
              type="button"
              role="menuitem"
              className={itemClass}
              onClick={() => {
                setOpen(false);
                setConfirmLogout(true);
              }}
            >
              <LogOut className="h-4 w-4" />
              Log out
            </button>
          </div>
        ) : null}
      </div>

      <Dialog
        open={confirmLogout}
        onOpenChange={setConfirmLogout}
        title="Confirm Logout"
        footer={
          <>
            <Button type="button" variant="outline" onClick={() => setConfirmLogout(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              onClick={() => {
                logout();
                setConfirmLogout(false);
              }}
            >
              Logout
            </Button>
          </>
        }
      >
        <p className="text-sm">Are you sure you want to log out?</p>
      </Dialog>
    </>
  );
}
