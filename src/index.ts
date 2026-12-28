import { restoreAttributes, saveAttributes } from '@y14e/attribute-utils';
import {
  containsComposed,
  focusElement,
  getActiveElement,
  getFocusables,
  getNextFocusable,
  getPreviousFocusable,
} from 'power-focusable';
import { VISUALLY_HIDDEN_CSS } from './constants';
import { resolveOptions } from './options';
import type { PortalOptions as Options } from './types';

export function createPortal(
  host: Element,
  container = document.body,
  options: Partial<Options> = {},
): () => void {
  if (!(host instanceof Element)) {
    console.warn('Invalid host element');
    return () => {};
  }

  if (host.hasAttribute('data-portaled')) {
    console.warn('Already portaled');
    return () => {};
  }

  if (containsComposed(host, container)) {
    console.warn('Host element cannot contain the container element');
    return () => {};
  }

  const instance = new Portal(host, container, options);
  return () => instance.destroy();
}

class Portal {
  static #instances = new WeakMap<Element, Portal>();

  #host: Element;
  #container: Element;
  #settings: Options;
  #entranceSentinel: HTMLSpanElement;
  #exitSentinel: HTMLSpanElement;
  #focusables = new Set<Element>();
  #controller: AbortController | null = null;
  #isDestroyed = false;

  constructor(host: Element, container: Element, options: Partial<Options> = {}) {
    this.#host = host;

    if (!(container instanceof Element)) {
      console.warn('Invalid container element. Fallback: <body> element.');
      container = document.body;
    }

    this.#container = container;
    this.#settings = resolveOptions(options);
    this.#entranceSentinel = this.#createSentinel();
    this.#exitSentinel = this.#createSentinel();
    this.#initialize();
  }

  destroy(): void {
    if (this.#isDestroyed) {
      return;
    }

    this.#isDestroyed = true;
    Portal.#instances.delete(this.#host);
    this.#controller?.abort();
    this.#controller = null;
    restoreAttributes([...this.#focusables]);
    this.#focusables.clear();
    this.#exitSentinel.after(this.#host);
    this.#entranceSentinel.remove();
    this.#exitSentinel.remove();
    this.#host.removeAttribute('data-portaled');
  }

  #initialize(): void {
    this.#host.before(this.#entranceSentinel);
    this.#entranceSentinel.after(this.#exitSentinel);
    this.#container.append(this.#host);
    this.#update();
    this.#controller = new AbortController();
    const { signal } = this.#controller;

    for (const sentinel of [this.#entranceSentinel, this.#exitSentinel]) {
      sentinel.addEventListener('focus', this.#onFocus, { signal });
    }

    this.#host.addEventListener('keydown', this.#onKeyDown, { signal });
    Portal.#instances.set(this.#host, this);
    this.#host.setAttribute('data-portaled', '');
  }

  #onFocus = (event: FocusEvent): void => {
    const { currentTarget: target, relatedTarget: previous } = event;

    if (!(previous instanceof Element)) {
      return;
    }

    if (target === this.#entranceSentinel) {
      if (this.#host.contains(previous)) {
        this.#focusOutside(true);
        return;
      }

      this.#update();
      const first = [...this.#focusables][0];
      first ? focusElement(first) : this.#focusOutside(false);
      return;
    }

    if (this.#host.contains(previous)) {
      this.#focusOutside(false);
      return;
    }

    this.#update();
    const last = [...this.#focusables].at(-1);
    last ? focusElement(last) : this.#focusOutside(true);
  };

  #onKeyDown = (event: Event): void => {
    if (!(event instanceof KeyboardEvent)) {
      return;
    }

    const { defaultPrevented, key, altKey, ctrlKey, metaKey, shiftKey } = event;

    if (defaultPrevented || key !== 'Tab' || altKey || ctrlKey || metaKey) {
      return;
    }

    const { anchor } = this.#settings;

    if (!anchor) {
      this.#update();
      const focusables = this.#getFocusables();

      if (focusables.length) {
        const active = getActiveElement();

        if (!active) {
          return;
        }

        const index = focusables.indexOf(active);

        if (index >= 0) {
          event.preventDefault();
          const focusable = focusables[index + (shiftKey ? -1 : 1)];
          focusable ? focusElement(focusable) : this.#focusSentinel(shiftKey);
        }

        return;
      }

      event.preventDefault();
      this.#focusOutside(shiftKey);
      return;
    }

    const portal = Portal.#instances.get(anchor);
    const outside = portal
      ? portal.#getOutside(shiftKey)
      : (shiftKey ? getPreviousFocusable : getNextFocusable)(document.body, {
          anchor,
          composed: true,
          filter: (v) => v === anchor || !containsComposed(anchor, v),
          include: (v) => v === anchor,
        });

    if (outside) {
      event.preventDefault();
      focusElement(outside);
    }
  };

  #update(): void {
    const current = new Set([
      ...this.#getFocusables(),
      ...getFocusables(this.#host, { composed: true }),
    ]);

    // Removed
    for (const focusable of this.#focusables) {
      if (!current.has(focusable)) {
        restoreAttributes(focusable);
        this.#focusables.delete(focusable);
      }
    }

    // Added
    for (const focusable of current) {
      if (!this.#focusables.has(focusable)) {
        this.#focusables.add(focusable);
        saveAttributes(focusable, 'tabindex');
        focusable.setAttribute('tabindex', '-1');
      }
    }
  }

  #createSentinel(): HTMLSpanElement {
    const sentinel = document.createElement('span');
    sentinel.setAttribute('aria-hidden', 'true');
    sentinel.setAttribute('data-portal-sentinel', '');
    sentinel.tabIndex = this.#settings.anchor === this.#host ? 0 : -1;

    if (!this.#settings.noInlineStyle) {
      sentinel.style.cssText += VISUALLY_HIDDEN_CSS;
    }

    return sentinel;
  }

  #focusSentinel(isPrevious: boolean): void {
    (isPrevious ? this.#entranceSentinel : this.#exitSentinel).focus();
  }

  #getFocusables(): Element[] {
    return getFocusables(this.#host, { composed: true, include: (v) => this.#focusables.has(v) });
  }

  #getOutside(isPrevious: boolean): Element | null {
    return (isPrevious ? getPreviousFocusable : getNextFocusable)(document.body, {
      anchor: isPrevious ? this.#entranceSentinel : this.#exitSentinel,
      composed: true,
    });
  }

  #focusOutside(isPrevious: boolean): void {
    const outside = this.#getOutside(isPrevious);
    outside && focusElement(outside);
  }
}

export type { Options as PortalOptions };
