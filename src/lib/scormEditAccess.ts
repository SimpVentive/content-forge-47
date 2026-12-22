// Who may open the SCORM editor: the platform admin, or the team's creator (the client's main admin).
import { supabase } from "@/integrations/supabase/client";

export function canEditScormPackages(profileRole: string | null | undefined, teamRole: string | null | undefined): boolean {
  return profileRole === "admin" || teamRole === "creator";
}

/** The signed-in user's role in their team, or null when they are in no team. */
export async function fetchTeamRole(userId: string): Promise<string | null> {
  const db = supabase as any;
  const { data } = await db.from("team_members").select("role").eq("user_id", userId).limit(1);
  return Array.isArray(data) && data[0]?.role ? String(data[0].role) : null;
}
