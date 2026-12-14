/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { ProcessStepType, StripConfig } from '../types/microfab';

export const DEFAULT_STEP_TITLES: Record<ProcessStepType, string> = {
  deposition: 'Thin Film Deposition',
  lithography: 'Photolithography Patterning',
  etch: 'Etch',
  strip: 'Photoresist Strip',
  liftoff: 'Metal Lift-off',
  cmp: 'Grind / Polish / Planarize',
  bonding: 'Wafer Bonding',
  'tape-frame': 'Mount on Tape & Frame',
  'edge-trim': 'Wafer Edge Trimming',
  dicing: 'Wafer Dicing',
  anneal: 'Thermal Dopant Drive-in / Anneal',
  substrate: 'Substrate Initialization',
};

export const STRIP_ACTION_TITLES: Record<StripConfig['stripType'], string> = {
  'resist-strip': 'Photoresist Strip',
  'metal-liftoff': 'Metal Lift-off',
  'sacrificial-release': 'MEMS Sacrificial Release',
};

export function getStripActionTitle(stripType?: StripConfig['stripType']): string {
  return (stripType && STRIP_ACTION_TITLES[stripType]) || DEFAULT_STEP_TITLES.strip;
}

export function isDefaultStripActionTitle(title: string): boolean {
  const norm = title.trim().toLowerCase();
  return (
    !norm ||
    norm === 'generic process step' ||
    norm === 'resist strip' ||
    norm === 'sacrificial release' ||
    Object.values(STRIP_ACTION_TITLES).some((t) => t.toLowerCase() === norm)
  );
}

export function getDefaultStepTitle(type: ProcessStepType): string {
  return DEFAULT_STEP_TITLES[type] || 'Generic Process Step';
}
