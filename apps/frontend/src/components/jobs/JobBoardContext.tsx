import * as React from "react";
import { socket } from "../../pages/resumes/socket";

interface JobBoardContextValue {
  /** Bumped whenever applied state may have changed elsewhere (e.g. a resume was generated). */
  refreshKey: number;
  refresh: () => void;
}

const JobBoardContext = React.createContext<JobBoardContextValue>({
  refreshKey: 0,
  refresh: () => {},
});

export function JobBoardProvider({ children }: { children: React.ReactNode }) {
  const [refreshKey, setRefreshKey] = React.useState(0);
  const refresh = React.useCallback(() => setRefreshKey((k) => k + 1), []);
  React.useEffect(() => {
    let disconnected = false;
    const onDisconnect = () => { disconnected = true; };
    const onConnect = () => {
      if (disconnected) refresh();
      disconnected = false;
    };
    socket.on("application:updated", refresh);
    socket.on("disconnect", onDisconnect);
    socket.on("connect_error", onDisconnect);
    socket.on("connect", onConnect);
    return () => {
      socket.off("application:updated", refresh);
      socket.off("disconnect", onDisconnect);
      socket.off("connect_error", onDisconnect);
      socket.off("connect", onConnect);
    };
  }, [refresh]);
  const value = React.useMemo(() => ({ refreshKey, refresh }), [refreshKey, refresh]);
  return <JobBoardContext.Provider value={value}>{children}</JobBoardContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export const useJobBoard = () => React.useContext(JobBoardContext);
