/** v0.9.0 Teil D: Antworten der API zu Fragebögen (siehe apps/api/src/surveys.controller.ts). */
export interface Question {
  id: string; type: "scale" | "number" | "choice" | "yesno" | "text"; label: string; min: number | null; max: number | null;
  minLabel: string | null; maxLabel: string | null; options: string[]; required: boolean; metricId: string | null;
}
export interface MineItem {
  roundId: string; title: string; kind: string; anonymous: boolean; closesAt: string;
  /** Durchgang nach einem Termin: welcher Termin gemeint ist. */
  event?: { type: string; startsAt: string } | null;
  players: { id: string; firstName: string; self: boolean; answered: boolean }[];
}
export interface ListItem {
  id: string; title: string; anonymous: boolean; schedule: string; results: string; subgroupName: string | null;
  startsOn: string; endsOn: string | null; archived: boolean; rounds: number; lastOpensAt: string | null;
}
export interface SurveyDetail {
  id: string; teamId: string; teamName: string; subgroupName: string | null; title: string; anonymous: boolean; results: string; schedule: string;
  weekdays: number[]; timeLocal: string | null; openHours: number; startsOn: string; endsOn: string | null; eventTypes: string[]; archived: boolean;
  canManage: boolean; questions: Question[];
  rounds: { id: string; opensAt: string; closesAt: string; open: boolean; responses: number; asked: number; eventType: string | null; eventStartsAt: string | null }[];
}
export interface RoundDetail {
  id: string; surveyId: string; title: string; anonymous: boolean; results: string; opensAt: string; closesAt: string; open: boolean; canSeeResults: boolean;
  questions: Question[]; players: { id: string; firstName: string; self: boolean; answered: boolean }[];
  /** Teil G: Vorbelegung je Frage (Minuten = Termindauer). */
  defaults?: Record<string, number>;
  event?: { type: string; startsAt: string } | null;
}
export interface Summary { questionId: string; count: number; mean: number | null; counts: Record<string, number>; texts: string[] }
export interface Results {
  roundId: string; title: string; anonymous: boolean; responses: number; asked: number; hiddenUntil: number | null; questions: Question[];
  summary: Summary[] | null; perPlayer: { playerId: string; name: string; answeredAt: string; answers: Record<string, number | string> }[] | null;
  missing?: string[] | null;
}
