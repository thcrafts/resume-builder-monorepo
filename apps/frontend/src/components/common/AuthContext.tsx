import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { toast } from "react-toastify";
import { getStoredToken, isTokenExpired, setStoredToken } from "../../utils/authSession";
import {
  registerSessionExpiredHandler,
  resetSessionExpiredHandling,
} from "../../utils/sessionExpiredHandler";

interface AuthContextType {
  token: string | null;
  login: (token: string) => void;
  logout: () => void;
  handleSessionExpired: () => void;
}

const AuthContext = createContext<AuthContextType | null>(null);

const AuthProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [token, setToken] = useState<string | null>(getStoredToken);

  const logout = useCallback(() => {
    setToken(null);
    setStoredToken(null);
    resetSessionExpiredHandling();
  }, []);

  const handleSessionExpired = useCallback(() => {
    logout();
    toast.error("Your session has expired. Please log in again.");
    // Avoid a hard reload loop when already on the login/register screens.
    if (!window.location.pathname.startsWith("/login") &&
        !window.location.pathname.startsWith("/register")) {
      window.location.replace("/login");
    }
  }, [logout]);

  const login = useCallback((newToken: string) => {
    resetSessionExpiredHandling();
    setToken(newToken);
    setStoredToken(newToken);
  }, []);

  useEffect(() => {
    registerSessionExpiredHandler(handleSessionExpired);
  }, [handleSessionExpired]);

  useEffect(() => {
    const storedToken = getStoredToken();
    if (storedToken && isTokenExpired(storedToken)) {
      handleSessionExpired();
    }
  }, [handleSessionExpired]);

  const value = useMemo(
    () => ({ token, login, logout, handleSessionExpired }),
    [token, login, logout, handleSessionExpired],
  );

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
};

// eslint-disable-next-line react-refresh/only-export-components
export const useAuth = () => useContext(AuthContext)!;
export default AuthProvider;
