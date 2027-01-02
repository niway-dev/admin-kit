// The people add-on without its Better Auth plugin: the host-neutral definition,
// model and service. A host on another stack imports this, so Better Auth never
// loads.
export * from './definition'
export * from './model'
export * from './service'
export type { NoteRights, PeopleNote, PeopleNotes } from './notes'
export type {
  AccountArchive,
  AccountDeletionOptions,
  AccountExportOptions,
  AccountPrivacy,
  DataModule,
  DeletionOutcome,
  DeletionStage,
  ExportModule,
  ExportModuleStatus,
  ListedDeletion,
  PreparedExport,
  PrivacyModule,
  ReviewRecord,
} from './privacy'
export type { PeopleSession, PeopleSessions } from './sessions'
export type {
  Audience,
  AudienceFilter,
  Segment,
  SegmentInput,
  Tag,
  TagAssignResult,
} from './audiences'
export type {
  CreatedInviteCode,
  InviteClaim,
  InviteReservation,
  PeopleInviteCode,
  PeopleInviteCodes,
} from './invite-codes'
