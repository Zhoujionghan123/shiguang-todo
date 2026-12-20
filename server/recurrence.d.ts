export interface RepeatRule { type: string; utcOffset?: number; interval?: number; anchor?: string; until?: string | null; paused?: boolean }
export const labels: string[], kinds: string[]
export function upcoming(due: string | null, rule: RepeatRule | null | undefined, today: string | null, count?: number): string[]
export function moveDates(task: import('../src/types').Task, dueDate: string): { dueDate: string; startDate: string | null; remindAt: string | null }
export function focusTasks<T extends import('../src/types').Task>(items: T[], today: string): T[]
