/** Product identity, never a substitute for tenant-published business facts. */
export function assistantIntroduction(businessName: string): string {
  return `${assistantGreeting(businessName)} What is your name, and how can I assist you? You can reply SKIP to continue without sharing your name.`;
}

export function assistantGreeting(businessName: string): string {
  return `Hi! I’m Mishti, the AI assistant for ${businessName}.`;
}

export function assistantWelcome(businessName: string): string {
  return `${assistantGreeting(businessName)} How can I assist you?`;
}

export function parseContactName(input: string): {
  name: string;
  request?: string;
} | null {
  const text = input
    .trim()
    .replace(/^(?:my name is|i am|i’m|i'm|this is)\s+/iu, '');
  // "I am looking for ..." describes a request, not the customer's name.
  // Keep requirements in the normal conversation path rather than replacing
  // them with MENU and saving the whole sentence as an identity.
  if (
    /^(?:(?:looking|searching)\s+for|interested\s+in|(?:trying|planning|hoping)\s+to)\b/iu.test(
      text,
    )
  )
    return null;
  const [name = '', ...rest] = text.split(/\s+(?:and|also)\s+|[,;]\s*/iu);
  if (
    name.length > 120 ||
    !/^[\p{L}\p{M}]+(?:[ .’'-][\p{L}\p{M}]+){0,5}$/u.test(name) ||
    /\b(?:hi|hello|hey|help|yes|no|skip|thanks|book|need|want|appointment|meeting|who|what|how|cancel|owner|menu|tell|show|please|services|information|price)\b/iu.test(
      name,
    )
  )
    return null;
  return {
    name,
    ...(rest.length ? { request: rest.join(' and ').trim() } : {}),
  };
}
