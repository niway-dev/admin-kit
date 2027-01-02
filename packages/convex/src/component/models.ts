import { buildAdminRoleModels, type ModelDefinition } from 'niway-admin-kit'
import type { ConvexExtraFields } from 'niway-admin-kit/adapters/convex'
import { buildModels as earlyAccessModels } from 'niway-admin-kit/early-access/definition'
import { buildModels as featureModels } from 'niway-admin-kit/features/definition'
import { buildModels as peopleModels } from 'niway-admin-kit/people/definition'
import { buildModels as waitlistModels } from 'niway-admin-kit/waitlist/definition'

/**
 * Every table of the kit and its four add-ons, without any host's
 * `additionalFields`: a component's schema is fixed when it is published. So the
 * optional tables of People are all here, empty until a host turns their option on.
 */
export const COMPONENT_MODELS: ModelDefinition[] = [
  ...buildAdminRoleModels(),
  ...featureModels(),
  ...waitlistModels({}),
  ...earlyAccessModels({}),
  ...peopleModels({
    tags: true,
    notes: true,
    inviteCodes: true,
    deletion: true,
    accountLink: true,
  }),
]

/** Where the host's `additionalFields` go: the two models that accept them. */
export const COMPONENT_EXTRA_FIELDS: ConvexExtraFields = {
  waitlistEntry: 'extra',
  earlyAccess: 'extra',
}
