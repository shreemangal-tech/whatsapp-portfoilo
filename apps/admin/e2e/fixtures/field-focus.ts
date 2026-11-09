import { expect, type Locator } from '@playwright/test';

export async function expectVisibleFieldFocus(
  field: Locator,
  context: string,
): Promise<void> {
  await expect(field).toHaveClass(/clinic-text-control/);
  await field.evaluate((element) => {
    if (element instanceof HTMLElement) element.focus({ preventScroll: true });
  });
  await expect(field).toBeFocused();
  const appearance = await field.evaluate((element) => {
    const frame = element.closest('.clinic-field-frame');
    const focusSurface = getComputedStyle(frame ?? element);
    const input = getComputedStyle(element);
    return {
      framed: frame !== null,
      outlineStyle: focusSurface.outlineStyle,
      outlineWidth: parseFloat(focusSurface.outlineWidth),
      innerOutline: input.outlineStyle,
      innerBorderWidth: parseFloat(input.borderTopWidth),
    };
  });
  expect(
    appearance.outlineStyle,
    `${context}: keyboard focus must remain visible`,
  ).toBe('solid');
  expect(
    appearance.outlineWidth,
    `${context}: focus indicator must be at least 3px`,
  ).toBeGreaterThanOrEqual(3);
  if (appearance.framed) {
    expect(
      appearance.innerOutline,
      `${context}: avoid a second outline inside the field`,
    ).toBe('none');
    expect(
      appearance.innerBorderWidth,
      `${context}: avoid an inner input border`,
    ).toBe(0);
  }
}
