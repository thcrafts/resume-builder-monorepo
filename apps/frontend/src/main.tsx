import * as React from "react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, Navigate, RouterProvider } from "react-router";
import { ToastContainer } from "react-toastify";
import "react-toastify/dist/ReactToastify.css";
import "./index.css";

import AuthProvider from "./components/common/AuthContext";
import ThemeModeProvider, { useThemeMode } from "./components/common/ThemeContext";
import ToastPositionProvider, {
  useToastPosition,
} from "./components/common/ToastPositionContext";
import ProtectedLayout from "./components/common/ProtectedLayout";
import NonPrivateLayout from "./components/common/NonPrivateLayout";
import LayoutWithoutHeader from "./components/common/LayoutWithoutHeader";
import { AiModelsProvider } from "./components/common/AiModelsContext";

function loadRoute(load: () => Promise<{ default: React.ComponentType }>) {
  return async () => ({ Component: (await load()).default });
}

function LoadingPage() {
  return <p role="status" className="p-4 text-sm text-muted-foreground">Loading…</p>;
}

const router = createBrowserRouter([
  {
    path: "/",
    HydrateFallback: LoadingPage,
    element: <ProtectedLayout requiredRole="admin" />,
    children: [
      { index: true, element: <Navigate to="/users" replace /> },
      {
        element: <LayoutWithoutHeader />,
        children: [
          { path: "users", lazy: loadRoute(() => import("./pages/users")) },
        ],
      },
    ],
  },

  {
    path: "/",
    HydrateFallback: LoadingPage,
    element: <ProtectedLayout requiredRole="user" />,
    children: [
      {
        // Job board on the left, resume app on the right.
        lazy: loadRoute(() => import("./components/layout/AppShell")),
        children: [
          { path: "resumes", lazy: loadRoute(() => import("./pages/resumes")) },
          { path: "resumes/new", lazy: loadRoute(() => import("./pages/resumes/CreateResume")) },
          { path: "fromjson", element: <Navigate to="/resumes/new?fromJson=1" replace /> },
          { path: "overview", lazy: loadRoute(() => import("./pages/overview")) },
          { path: "admin/overview", lazy: loadRoute(() => import("./pages/admin/overview")) },
          { path: "settings", lazy: loadRoute(() => import("./pages/profile")) },
        ],
      },
    ],
  },

  {
    path: "/",
    HydrateFallback: LoadingPage,
    element: <NonPrivateLayout />,
    children: [
      { path: "login", lazy: loadRoute(() => import("./pages/login")) },
      { path: "register", lazy: loadRoute(() => import("./pages/register")) },
    ],
  },

  { path: "*", element: <Navigate to="/login" replace /> },
]);

const AppContent: React.FC = () => {
  const { mode } = useThemeMode();
  const { position } = useToastPosition();

  return (
    <>
      <RouterProvider router={router} />
      <ToastContainer
        key={position}
        position={position}
        autoClose={3000}
        hideProgressBar={false}
        newestOnTop={false}
        closeOnClick
        rtl={false}
        pauseOnFocusLoss
        draggable
        pauseOnHover
        theme={mode}
      />
    </>
  );
};

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AuthProvider>
      <ThemeModeProvider>
        <ToastPositionProvider>
          <AiModelsProvider>
            <AppContent />
          </AiModelsProvider>
        </ToastPositionProvider>
      </ThemeModeProvider>
    </AuthProvider>
  </StrictMode>
);
