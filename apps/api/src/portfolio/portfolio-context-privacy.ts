/** Mask direct contact identifiers while retaining standalone calendar dates. */
export function redactConversationContacts(input: string): string {
  return input
    .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/giu, '[email]')
    .replace(
      /\b\d{4}-\d{2}-\d{2}\b|\+?\p{Nd}(?:[\p{Zs}().-]*\p{Nd}){6,}/gu,
      (value) => (/^\d{4}-\d{2}-\d{2}$/u.test(value) ? value : '[number]'),
    );
}
