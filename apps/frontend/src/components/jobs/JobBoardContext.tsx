import * as React from "react";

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
  const value = React.useMemo(() => ({ refreshKey, refresh }), [refreshKey, refresh]);
  return <JobBoardContext.Provider value={value}>{children}</JobBoardContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export const useJobBoard = () => React.useContext(JobBoardContext);
