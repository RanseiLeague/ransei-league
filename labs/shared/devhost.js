// Dev wording only on localhost: shipped pages must not tell a player to run launchers or npm. Used for the tail of data-loader error messages.
export const isDevHost = () => /^(localhost|127\.0\.0\.1|\[::1\])$/.test((globalThis.location && globalThis.location.hostname) || '');
export const buildHint = () => isDevHost() ? 'Build the data with your own ROM first (launchers/build.command).' : 'Open the start page and rebuild from your ROM.';
