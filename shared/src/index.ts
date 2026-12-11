// Types and validation schemas shared by web/ and server/. The schemas use zod/mini, whose
// functions a bundle takes one by one, so web/ pays only for the ones it uses.
export {
  ADMIN_ACTIONS,
  adminBanSchema,
  adminRoleSchema,
  type AdminAction,
  type AdminBan,
  type AdminRole,
} from './admin.ts'
export { ERROR_CODES, type ErrorCode } from './errors.ts'
export { messageSendSchema, type MessageSend } from './message.ts'
export { messageReportSchema, REPORT_REASONS, type MessageReport } from './report.ts'
export { roomKeySchema, roomPayloadSchema, type RoomKey } from './room-key.ts'

/** An AniList media ID. */
export type AnimeId = number
