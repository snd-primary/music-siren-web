import type { Song } from './types';
import { IEJI, IEJI_IGA } from './ieji';
import { BRAHMS_LULLABY } from './brahms-lullaby';
import { FURUSATO } from './furusato';

export { IEJI, IEJI_IGA, BRAHMS_LULLABY, FURUSATO };
export * from './types';

export const SONGS: readonly Song[] = [IEJI_IGA, IEJI, FURUSATO, BRAHMS_LULLABY];
