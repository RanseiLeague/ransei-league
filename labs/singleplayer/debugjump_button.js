// The Settings > Debug button that opens the debug run setup (levels runs only). Kept apart from debugjump.js so the settings panel only loads the setup module on click.
import { dsButton, buttonWidth } from '../shared/dsui/domButton.js';
import { txtButton } from '../shared/text.js';
import { S } from './main.js';
export const debugSetupButton = c => () => txtButton('Open', async () => { if (!S.run?.levels) return; document.querySelector('.overlay')?.remove(); const m = await import('./debugjump.js'); c.open('Debug run setup', m.debugJumpPanel); }, { frameK: c.k, w: buttonWidth('Open') });
