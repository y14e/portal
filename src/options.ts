import type { PortalOptions as Options } from './types';

export function resolveOptions(options: Partial<Options>): Options {
  let { anchor = null, noInlineStyle = false } = options;

  if (!(anchor instanceof Element)) {
    console.warn('Invalid anchor element. Fallback: null.');
    anchor = null;
  }

  if (typeof noInlineStyle !== 'boolean') {
    console.warn('Invalid noInlineStyle option. Fallback: false.');
    noInlineStyle = false;
  }

  return { anchor, noInlineStyle };
}
