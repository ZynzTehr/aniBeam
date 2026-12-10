// Web's copy of the report reasons (fixed choice 23): web never imports shared/, and
// shared/src/web-report.test.ts holds this list to shared/src/report.ts's.

/** Why a message is reported, in the order the report row offers them. */
export const REPORT_REASONS = ['spoiler', 'abuse', 'spam', 'other'] as const

export type ReportReason = (typeof REPORT_REASONS)[number]
