import { type ComponentDefinition, defineComponent } from 'convex/server'

// Annotated so the declaration carries no type arguments: newer `convex` infers a
// second one that the older releases in the peer range do not accept.
const component: ComponentDefinition = defineComponent('adminKit')

export default component
