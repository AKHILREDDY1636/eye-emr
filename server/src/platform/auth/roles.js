// The six roles from the assessment, and the console each one lands on.
// This is the single source for role → console; the client gets it from
// /api/auth/me instead of keeping its own copy.
export const ROLES = Object.freeze({
  FRONT_OFFICE: 'FRONT_OFFICE',
  OPTOMETRIST: 'OPTOMETRIST',
  DOCTOR: 'DOCTOR',
  COUNSELOR: 'COUNSELOR',
  BILLING: 'BILLING',
  ADMIN: 'ADMIN',
});

export const CONSOLES = Object.freeze({
  FRONT_OFFICE: { key: 'front-office', title: 'Front office' },
  OPTOMETRIST: { key: 'optometrist', title: 'Optometrist' },
  DOCTOR: { key: 'doctor', title: 'Doctor' },
  COUNSELOR: { key: 'counselor', title: 'Counselor' },
  BILLING: { key: 'billing', title: 'Billing' },
  ADMIN: { key: 'admin', title: 'Admin' },
});

export function consoleFor(role) {
  const c = CONSOLES[role];
  return c ? { ...c, path: `/console/${c.key}` } : null;
}

export const isRole = (value) => Object.hasOwn(ROLES, value);
