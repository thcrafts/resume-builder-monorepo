import * as React from "react";
import { Link } from "react-router";
import { Plus } from "lucide-react";
import { getMyStats, type UserStats } from "../../services/statsService";
import { RangePicker } from "../../components/charts/StatTile";
import { StatsBody } from "./StatsBody";
import { FinanceReport } from "./FinanceReport";
import { getOpenrouterUsage, type OpenRouterKeyUsage } from "../../services/userService";
import { useStatsRange } from "./statsHelpers";
import { Button } from "../../components/ui/button";
import { Alert, Spinner } from "../../components/ui/misc";

const RANGE_KEY = "overview.range";

const Overview: React.FC = () => {
  const { range, setRange, from, to } = useStatsRange(RANGE_KEY);
  const [stats, setStats] = React.useState<UserStats | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [keyUsage, setKeyUsage] = React.useState<OpenRouterKeyUsage | null>(null);

  // OpenRouter's own numbers for the key (balance, monthly use). Optional:
  // no key or a failed call just leaves the balance tile empty.
  React.useEffect(() => {
    let cancelled = false;
    getOpenrouterUsage()
      .then((u) => !cancelled && setKeyUsage(u))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  React.useEffect(() => {
    let cancelled = false;
    setError(null);
    getMyStats(from, to)
      .then((s) => !cancelled && setStats(s))
      .catch(() => !cancelled && setError("Could not load your stats."));
    return () => {
      cancelled = true;
    };
  }, [from, to]);

  return (
    <div className="mx-auto max-w-[1200px] space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold">Overview</h1>
          <p className="text-sm text-muted-foreground">How many resumes you build each day, and what the AI costs.</p>
        </div>
        <div className="flex items-center gap-2">
          <RangePicker value={range} onChange={setRange} />
          <Link to="/resumes/new">
            <Button type="button" size="sm">
              <Plus className="h-4 w-4" />
              Generate
            </Button>
          </Link>
        </div>
      </div>
      {error ? <Alert variant="destructive">{error}</Alert> : null}
      {stats ? (
        <div className="space-y-8">
          <StatsBody stats={stats} />
          <FinanceReport finance={stats.finance} keyUsage={keyUsage} />
        </div>
      ) : !error ? (
        <div className="flex min-h-[40vh] items-center justify-center">
          <Spinner className="h-8 w-8" />
        </div>
      ) : null}
    </div>
  );
};

export default Overview;
