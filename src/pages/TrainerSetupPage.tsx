import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/hooks/useAuth";
import { TrainerSetup } from "@/components/contentforge/TrainerSetup";
import { canManageVideos, type Role } from "@/lib/trainerUx";

// Trainers are set up here, once per trainer, and are then used by any course's Package tab.
const db = supabase as unknown as {
  from: (table: string) => {
    select: (cols: string) => { eq: (col: string, value: string) => { limit: (n: number) => Promise<{ data: { team_id: string | null; role: string }[] | null }> } };
  };
};

export default function TrainerSetupPage() {
  const { user } = useAuth();
  const [team, setTeam] = useState<{ teamId: string | null; role: Role | null } | null>(null);

  useEffect(() => {
    if (!user) return;
    db.from("team_members").select("team_id, role").eq("user_id", user.id).limit(1).then(({ data }) => {
      const first = data?.[0];
      setTeam({ teamId: first?.team_id ?? null, role: (first?.role as Role) ?? null });
    });
  }, [user]);

  if (!user) return null;

  return (
    <main className="mx-auto max-w-3xl space-y-6 p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-[20px] font-semibold">Manage trainers</h1>
        <Link to="/studio" className="text-[12px] underline">Back to the course builder</Link>
      </div>
      {team === null && <p className="text-[13px] text-muted-foreground">Loading…</p>}
      {team !== null && !team.teamId && (
        <p className="text-[13px] text-muted-foreground">You are not in a team yet, so a trainer cannot be added.</p>
      )}
      {team !== null && team.teamId && !canManageVideos(team.role) && (
        <p className="text-[13px] text-muted-foreground">Only creators and admins can set up trainers.</p>
      )}
      {team !== null && team.teamId && canManageVideos(team.role) && (
        <TrainerSetup userId={user.id} teamId={team.teamId} />
      )}
    </main>
  );
}
