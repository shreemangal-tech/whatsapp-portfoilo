import { createElement, type ReactElement } from 'react';

export const DOCUMENT_LANGUAGE = 'en-IN';
export const MAIN_CONTENT_ID = 'main-content';

export function SkipLink(): ReactElement {
  return createElement(
    'a',
    { className: 'skip-link', href: `#${MAIN_CONTENT_ID}` },
    'Skip to main content',
  );
}
