export interface Criterion { id: string; name: string; hint: string; scaleMax: number; archived: boolean }
export interface Assessment {
  id: string; heldOn: string; team: string; author: string | null; strengths: string; goals: string; shared: boolean;
  scores: { criterionId: string; name: string; scaleMax: number; value: number }[];
  /** Nur für den Trainerstab. */
  staffNote?: string; revision?: number;
}
export interface PlayerAssessments { canManage: boolean; name: string; teams: { id: string; name: string }[]; criteria: Criterion[]; items: Assessment[] }
