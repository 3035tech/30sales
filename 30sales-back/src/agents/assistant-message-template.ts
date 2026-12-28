export const ASSISTANT_MESSAGE_TEMPLATE_VARIABLES = ['first_name', 'company_name', 'business_line', 'sender_name', 'greeting'] as const;

export type AssistantMessageTemplateContext = {
  firstName: string | null;
  companyName: string;
  businessLine: string;
  senderName: string | null;
  timeZone?: string;
};

function greetingForTimeZone(timeZone: string): string {
  const hour = Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hour12: false, timeZone }).format(new Date()));
  return hour < 12 ? 'Bom dia' : 'Boa tarde';
}

export function invalidAssistantMessageTemplateVariables(template: string): string[] {
  const tokenPattern = /\{\{\s*([^{}\s]+)\s*\}\}/g;
  const variables = [...template.matchAll(tokenPattern)].map((match) => match[1]);
  const allowedVariables = new Set<string>(ASSISTANT_MESSAGE_TEMPLATE_VARIABLES);
  const invalid = variables.filter((variable) => !allowedVariables.has(variable));
  if (template.replace(tokenPattern, '').includes('{{') || template.replace(tokenPattern, '').includes('}}')) invalid.push('malformed');
  return [...new Set(invalid)];
}

export function renderAssistantMessageTemplate(template: string, context: AssistantMessageTemplateContext): string {
  if (invalidAssistantMessageTemplateVariables(template).length > 0) return '';
  const values: Record<(typeof ASSISTANT_MESSAGE_TEMPLATE_VARIABLES)[number], string> = {
    first_name: context.firstName?.trim().split(/\s+/)[0] ?? '',
    company_name: context.companyName.trim(),
    business_line: context.businessLine.trim(),
    sender_name: context.senderName?.trim().split(/\s+/)[0] ?? '',
    greeting: context.timeZone ? greetingForTimeZone(context.timeZone) : 'Olá',
  };
  const rendered = template.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (_token, variable: string) => {
    switch (variable) {
      case 'first_name': return values.first_name;
      case 'company_name': return values.company_name;
      case 'business_line': return values.business_line;
      case 'sender_name': return values.sender_name;
      case 'greeting': return values.greeting;
      default: return '';
    }
  });
  return rendered
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.!?;:])/g, '$1')
    .replace(/[,;:]\s*([!?])/g, '$1')
    .replace(/([,;])\s*([,;])+/g, '$1')
    .replace(/^\s*[,;:]+\s*/, '')
    .trim();
}
