import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/hooks/useAuth";
import { TrainerSetup } from "@/components/contentforge/TrainerSetup";

// Trainers are set up here, once per trainer, and are then used by any course's Package tab.
const db = supabase as unknown as {
  from: (table: string) => {
    select: (cols: string) => { eq: (col: string, value: string) => { limit: (n: number) => Promise<{ data: { team_id: string | null }[] | null }> } };
  };
};

export default function TrainerSetupPage() {
  const { user } = useAuth();
  const [teamId, setTeamId] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    if (!user) return;
    db.from("team_members").select("team_id").eq("user_id", user.id).limit(1).then(({ data }) => {
      setTeamId(data?.[0]?.team_id ?? null);
    });
  }, [user]);

  if (!user) return null;

  return (
    <main className="mx-auto max-w-3xl space-y-6 p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-[20px] font-semibold">Manage trainers</h1>
        <Link to="/studio" className="text-[12px] underline">Back to the course builder</Link>
      </div>
      {teamId === undefined && <p className="text-[13px] text-muted-foreground">Loading…</p>}
      {teamId === null && (
        <p className="text-[13px] text-muted-foreground">You are not in a team yet, so a trainer cannot be attached.</p>
      )}
      {teamId && <TrainerSetup userId={user.id} teamId={teamId} />}
    </main>
  );
}
