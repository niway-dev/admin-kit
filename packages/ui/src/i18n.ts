export const LOCALES = ['en', 'es'] as const
export type Locale = (typeof LOCALES)[number]

const en = {
  'common.loading': 'Loading…',
  'common.retry': 'Try again',
  'common.cancel': 'Cancel',
  'common.close': 'Close',
  'common.yes': 'Yes',
  'common.no': 'No',
  'common.none': '—',

  'status.pending': 'Pending',
  'status.approved': 'Approved',
  'status.rejected': 'Rejected',
  'status.completed': 'Completed',
  'status.all': 'All',

  'panel.nav': 'Sections',
  'panel.noAddons.title': 'Nothing is enabled yet',
  'panel.noAddons.body':
    'No add-on answered. Check that the backend plugins are installed and that the client points at them.',
  'panel.unauthorized.title': 'Sign in to continue',
  'panel.unauthorized.body': 'The admin panel needs a signed-in admin.',
  'panel.forbidden.title': 'Admin access is required',
  'panel.forbidden.body': 'Your account is signed in, but it is not an admin of this app.',
  'panel.forbidden.admin-since': 'Your account is not an admin.',
  'panel.forbidden.role': 'Your account does not have an admin role.',
  'panel.forbidden.users': 'Your account is not on the list of admins.',
  'panel.forbidden.email-domains': 'Your email domain is not allowed.',
  'panel.forbidden.ip-allowlist': 'Your network address is not allowed.',
  'panel.forbidden.url-token': 'The access token is missing or wrong.',
  'panel.forbidden.sso-group': 'Your single sign-on group is not allowed.',
  'panel.error.title': 'Something went wrong',

  'waitlist.title': 'Waitlist',
  'waitlist.search': 'Search by email',
  'waitlist.filter.source': 'Source',
  'waitlist.filter.locale': 'Language',
  'waitlist.filter.any': 'Any',
  'waitlist.stats.total': 'Total',
  'waitlist.empty.title': 'No entries',
  'waitlist.empty.body': 'Nobody matches these filters yet.',
  'waitlist.col.email': 'Email',
  'waitlist.col.status': 'Status',
  'waitlist.col.position': '#',
  'waitlist.col.source': 'Source',
  'waitlist.col.locale': 'Language',
  'waitlist.col.createdAt': 'Joined',
  'waitlist.col.decidedAt': 'Decided',
  'waitlist.col.actions': 'Actions',
  'waitlist.selectAll': 'Select all rows on this page',
  'waitlist.selectRow': 'Select {email}',
  'waitlist.selected': '{count} selected',
  'waitlist.approve': 'Approve',
  'waitlist.reject': 'Reject',
  'waitlist.details': 'Details',
  'waitlist.page': '{from}–{to} of {total}',
  'waitlist.previous': 'Previous',
  'waitlist.next': 'Next',
  'waitlist.confirm.approve.title': 'Approve {count} entries?',
  'waitlist.confirm.approve.body': 'They move to approved and the onApprove hook runs for each.',
  'waitlist.confirm.reject.title': 'Reject {count} entries?',
  'waitlist.confirm.reject.body': 'They move to rejected and the onReject hook runs for each.',
  'waitlist.confirm.action.title': 'Run “{action}” on {count} entries?',
  'waitlist.confirm.action.body': 'The action declared in the backend runs once per entry.',
  'waitlist.toast.approved': 'Approved {count}',
  'waitlist.toast.rejected': 'Rejected {count}',
  'waitlist.toast.skipped': '{count} skipped because they were already decided',
  'waitlist.toast.missing': '{count} not found',
  'waitlist.toast.actionOk': '“{action}” ran on {count}',
  'waitlist.toast.actionFailed': '“{action}” failed for {count}',
  'waitlist.toast.failed': 'The request failed',

  'form.email': 'Email',
  'form.submit': 'Join the waitlist',
  'form.submitting': 'Joining…',
  'form.joined': 'You are on the list. Your place: #{position}.',
  'form.alreadyJoined': 'This email is already on the list. Your place: #{position}.',
  'form.invalidEmail': 'Enter a valid email address.',
  'form.required': 'This field is required.',
  'form.failed': 'We could not add you. Try again in a moment.',
  'form.optional': 'Optional',

  'earlyAccess.request': 'Request early access',
  'earlyAccess.requesting': 'Requesting…',
  'earlyAccess.pending': 'Request sent',
  'earlyAccess.approved': 'You have early access',
  'earlyAccess.rejected': 'Not available for you yet',
  'earlyAccess.failed': 'We could not send the request.',
} as const

export type MessageKey = keyof typeof en

const es: Record<MessageKey, string> = {
  'common.loading': 'Cargando…',
  'common.retry': 'Reintentar',
  'common.cancel': 'Cancelar',
  'common.close': 'Cerrar',
  'common.yes': 'Sí',
  'common.no': 'No',
  'common.none': '—',

  'status.pending': 'Pendiente',
  'status.approved': 'Aprobado',
  'status.rejected': 'Rechazado',
  'status.completed': 'Completado',
  'status.all': 'Todos',

  'panel.nav': 'Secciones',
  'panel.noAddons.title': 'Todavía no hay nada habilitado',
  'panel.noAddons.body':
    'Ningún add-on respondió. Revisa que los plugins del backend estén instalados y que el cliente apunte a ellos.',
  'panel.unauthorized.title': 'Inicia sesión para continuar',
  'panel.unauthorized.body': 'El panel necesita una sesión de administrador.',
  'panel.forbidden.title': 'Se requiere acceso de administrador',
  'panel.forbidden.body': 'Tu cuenta tiene sesión, pero no es administradora de esta app.',
  'panel.forbidden.admin-since': 'Tu cuenta no es administradora.',
  'panel.forbidden.role': 'Tu cuenta no tiene un rol de administrador.',
  'panel.forbidden.users': 'Tu cuenta no está en la lista de administradores.',
  'panel.forbidden.email-domains': 'El dominio de tu correo no está permitido.',
  'panel.forbidden.ip-allowlist': 'Tu dirección de red no está permitida.',
  'panel.forbidden.url-token': 'Falta el token de acceso o es incorrecto.',
  'panel.forbidden.sso-group': 'Tu grupo de inicio de sesión único no está permitido.',
  'panel.error.title': 'Algo salió mal',

  'waitlist.title': 'Lista de espera',
  'waitlist.search': 'Buscar por correo',
  'waitlist.filter.source': 'Origen',
  'waitlist.filter.locale': 'Idioma',
  'waitlist.filter.any': 'Cualquiera',
  'waitlist.stats.total': 'Total',
  'waitlist.empty.title': 'Sin registros',
  'waitlist.empty.body': 'Nadie coincide con estos filtros todavía.',
  'waitlist.col.email': 'Correo',
  'waitlist.col.status': 'Estado',
  'waitlist.col.position': '#',
  'waitlist.col.source': 'Origen',
  'waitlist.col.locale': 'Idioma',
  'waitlist.col.createdAt': 'Registro',
  'waitlist.col.decidedAt': 'Decisión',
  'waitlist.col.actions': 'Acciones',
  'waitlist.selectAll': 'Seleccionar todas las filas de esta página',
  'waitlist.selectRow': 'Seleccionar {email}',
  'waitlist.selected': '{count} seleccionados',
  'waitlist.approve': 'Aprobar',
  'waitlist.reject': 'Rechazar',
  'waitlist.details': 'Detalle',
  'waitlist.page': '{from}–{to} de {total}',
  'waitlist.previous': 'Anterior',
  'waitlist.next': 'Siguiente',
  'waitlist.confirm.approve.title': '¿Aprobar {count} registros?',
  'waitlist.confirm.approve.body': 'Pasan a aprobados y se ejecuta el hook onApprove por cada uno.',
  'waitlist.confirm.reject.title': '¿Rechazar {count} registros?',
  'waitlist.confirm.reject.body': 'Pasan a rechazados y se ejecuta el hook onReject por cada uno.',
  'waitlist.confirm.action.title': '¿Ejecutar «{action}» en {count} registros?',
  'waitlist.confirm.action.body':
    'La acción declarada en el backend se ejecuta una vez por registro.',
  'waitlist.toast.approved': '{count} aprobados',
  'waitlist.toast.rejected': '{count} rechazados',
  'waitlist.toast.skipped': '{count} omitidos porque ya estaban decididos',
  'waitlist.toast.missing': '{count} no encontrados',
  'waitlist.toast.actionOk': '«{action}» se ejecutó en {count}',
  'waitlist.toast.actionFailed': '«{action}» falló en {count}',
  'waitlist.toast.failed': 'La solicitud falló',

  'form.email': 'Correo',
  'form.submit': 'Unirme a la lista de espera',
  'form.submitting': 'Enviando…',
  'form.joined': 'Estás en la lista. Tu lugar: #{position}.',
  'form.alreadyJoined': 'Este correo ya está en la lista. Tu lugar: #{position}.',
  'form.invalidEmail': 'Escribe un correo válido.',
  'form.required': 'Este campo es obligatorio.',
  'form.failed': 'No pudimos registrarte. Inténtalo de nuevo en un momento.',
  'form.optional': 'Opcional',

  'earlyAccess.request': 'Solicitar acceso anticipado',
  'earlyAccess.requesting': 'Solicitando…',
  'earlyAccess.pending': 'Solicitud enviada',
  'earlyAccess.approved': 'Tienes acceso anticipado',
  'earlyAccess.rejected': 'Todavía no está disponible para ti',
  'earlyAccess.failed': 'No pudimos enviar la solicitud.',
}

const catalogs: Record<Locale, Record<MessageKey, string>> = { en, es }

export type Translate = (key: MessageKey, values?: Record<string, string | number>) => string

/** Falls back to English for an unknown locale, so a typo shows text, not keys. */
export function createTranslator(locale: string): Translate {
  const catalog = catalogs[locale as Locale] ?? en
  return (key, values) =>
    catalog[key].replace(/\{(\w+)\}/g, (match, name: string) =>
      values && name in values ? String(values[name]) : match,
    )
}

/**
 * The message key that explains why `policy` denied the request, or `null` when
 * the policy is not a built-in (a host's `custom` id) so the generic text shows.
 */
export function forbiddenReasonKey(policy: string | undefined): MessageKey | null {
  if (!policy) return null
  const key = `panel.forbidden.${policy}`
  return Object.hasOwn(en, key) ? (key as MessageKey) : null
}
