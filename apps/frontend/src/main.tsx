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
import Login from "./pages/login";
import Register from "./pages/register";
import Users from "./pages/users";
import Resumes from "./pages/resumes";
import CreateResume from "./pages/resumes/CreateResume";
import LayoutWithoutHeader from "./components/common/LayoutWithoutHeader";
import { AiModelsProvider } from "./components/common/AiModelsContext";
import Profile from "./pages/profile";
import AppShell from "./components/layout/AppShell";
import Overview from "./pages/overview";
import AdminOverview from "./pages/admin/overview";

const router = createBrowserRouter([
  {
    path: "/",
    element: <ProtectedLayout requiredRole="admin" />,
    children: [
      { index: true, element: <Navigate to="/users" replace /> },
      {
        element: <LayoutWithoutHeader />,
        children: [
          { path: "users", element: <Users /> },
        ],
      },
    ],
  },

  {
    path: "/",
    element: <ProtectedLayout requiredRole="user" />,
    children: [
      {
        // Job board on the left, resume app on the right.
        element: <AppShell />,
        children: [
          { path: "resumes", element: <Resumes /> },
          { path: "resumes/new", element: <CreateResume /> },
          { path: "fromjson", element: <Navigate to="/resumes/new?fromJson=1" replace /> },
          { path: "overview", element: <Overview /> },
          { path: "admin/overview", element: <AdminOverview /> },
          { path: "settings", element: <Profile /> },
        ],
      },
    ],
  },

  {
    path: "/",
    element: <NonPrivateLayout />,
    children: [
      { path: "login", element: <Login /> },
      { path: "register", element: <Register /> },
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
