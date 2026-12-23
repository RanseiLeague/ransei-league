// Telemetry constants shared by every telemetry module. No logic, no imports.
// Opt-in anonymous run reports: OFF by default; nothing is prepared or sent until the player says yes.
export const ENDPOINT = '/t/v1';                       // same-origin POST (CSP connect-src 'self' stays as is)
export const SETTING_ID = 'opt-telemetry';             // settings registry id (labs/shared/settingsdef.js)
export const OPTIN_KEY = 'conquest.telemetry.optin';   // '1' = On, anything else / missing = Off
export const ASKED_KEY = 'conquest.telemetry.asked';   // '1' once the first-launch prompt was answered
export const CONSENT_KEY = 'conquest.telemetry.consent'; // SPECIES_CONSENT once the player said yes to a wording that names species numbers; without it none are sent
export const SPECIES_CONSENT = '3';
export const PENDING_KEY = 'conquest.telemetry.pending'; // at most ONE abandoned-run report, sent once at the next launch, then deleted
export const MAX_BYTES = 32768;                        // hard cap of one POST body (schema v2; a v1 record keeps its own 16 KB cap in event.js)
export const MAX_BATTLES = 120;
