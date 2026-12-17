import { scheduleLabel, type ReportSchedule } from '../schedule/volume'

// The plan bubble. Once onboarding is confirmed, Scoop plays back what it will watch and proposes the weekly
// report slot, in one text that ends with one question. Code writes it, not the model, so the watch list is
// exactly what the scans search and the slot is exactly what the tick sends. Any answer is optional: silence
// keeps the slot they were shown, "no" turns it off, "fridays 4pm" moves it (set_report_schedule).

/** Words the turn looks for in Scoop's last text to know the plan question is open. */
export const PLAN_MARK = "here's what i'll keep an eye on"

const list = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}` : (xs[0] ?? ''))

export function planText(o: { competitors: string[]; buyerProblems: string[]; schedule: Pick<ReportSchedule, 'day' | 'hour'> }) {
  const watch = [
    o.competitors.length ? list(o.competitors.slice(0, 3)) : 'your competitors',
    ...(o.buyerProblems[0] ? [`buyers looking for a fix (${o.buyerProblems[0].toLowerCase()})`] : []),
    'who the AI answer engines recommend',
  ]
  return `${PLAN_MARK}: ${list(watch)}. the full read lands ${scheduleLabel(o.schedule)} your time, that work?`
}

/** Model context for the reply right after the plan bubble. */
export const PLAN_CONTEXT =
  "Your last text played back what you'll watch and proposed the weekly report slot. If they answer it: a yes (yes, ok, 👍, sounds good) -> set_report_schedule weekly=true; " +
  'another day or time -> set_report_schedule with it; no -> weekly=false. If they change the watch list (add or drop a rival or topic), call save_brand with the new list and confirmed=true. ' +
  "Confirm in one short line. If they talk about something else, just answer that and don't ask again: the slot you proposed stands."
