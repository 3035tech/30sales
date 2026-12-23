import { Injectable, Logger } from '@nestjs/common';
import { env } from '../config/env';

type Message = { direction: string; body: string | null; occurredAt: Date };

type GenerateInput = {
  contactFirstName: string;
  contactName: string | null;
  accountName: string | null;
  recentMessages: Message[];
  followUpReason?: string | null;
};

@Injectable()
export class FollowUpMessageGeneratorService {
  private readonly logger = new Logger(FollowUpMessageGeneratorService.name);

  async generate(input: GenerateInput): Promise<string | null> {
    if (!env.ANTHROPIC_API_KEY) {
      this.logger.warn('ANTHROPIC_API_KEY not configured; follow-up AI message generation is unavailable.');
      return null;
    }

    const systemPrompt = this.buildSystemPrompt(input);
    const userPrompt = this.buildUserPrompt(input);

    try {
      const response = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'anthropic-version': '2023-06-01',
          'x-api-key': env.ANTHROPIC_API_KEY,
        },
        body: JSON.stringify({
          model: 'claude-haiku-4-5-20251001',
          max_tokens: 500,
          system: systemPrompt,
          messages: [{ role: 'user', content: userPrompt }],
          tools: [followUpTool],
          tool_choice: { type: 'tool', name: followUpTool.name },
        }),
      });

      if (!response.ok) {
        this.logger.error(`Anthropic API error ${response.status} generating follow-up message`);
        return null;
      }

      const data = await response.json() as AnthropicResponse;
      const toolUse = data.content?.find((b) => b.type === 'tool_use' && b.name === followUpTool.name);
      if (!toolUse || toolUse.type !== 'tool_use') return null;

      const result = toolUse.input as { messageText: string };
      return result.messageText?.trim() || null;
    } catch (error) {
      this.logger.error(`Failed to generate follow-up message: ${String(error)}`);
      return null;
    }
  }

  private buildSystemPrompt(input: GenerateInput): string {
    const name = input.contactName ?? input.contactFirstName;
    const company = input.accountName ?? 'a empresa';
    const reasonLine = input.followUpReason ? `\n- Motivo deste contato (combinado anteriormente): ${input.followUpReason}` : '';
    return `Você é um assistente de vendas especializado em follow-up. Sua tarefa é redigir uma mensagem de follow-up personalizada e natural para o WhatsApp.

Contexto do contato:
- Nome: ${name}
- Empresa: ${company}${reasonLine}

Diretrizes:
- Escreva em primeira pessoa, de forma natural e conversacional para WhatsApp
- Se houver um motivo combinado, faça referência a ele de forma natural (ex: "conforme combinado", "como você mencionou")
- Use o histórico da conversa para personalizar a mensagem — referencie pontos específicos discutidos
- Não seja genérico; a mensagem deve soar como um acompanhamento genuíno
- Seja conciso (2–4 frases no máximo)
- Não invente fatos ou informações que não estejam no histórico
- Se não houver histórico, crie uma mensagem de retomada de contato profissional e amigável
- Não inclua saudações formais excessivas; WhatsApp é mais direto`;
  }

  private buildUserPrompt(input: GenerateInput): string {
    if (input.recentMessages.length === 0) {
      return `Não há histórico de mensagens disponível. Gere uma mensagem de follow-up para ${input.contactFirstName} da empresa ${input.accountName ?? 'empresa não identificada'}.`;
    }

    const chronological = [...input.recentMessages].sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());
    const historyText = chronological
      .map((m) => `[${m.direction === 'inbound' ? 'Lead' : 'Nós'}]: ${m.body}`)
      .join('\n');

    return `Histórico da conversa com ${input.contactFirstName} (${input.accountName ?? 'empresa não identificada'}):\n\n${historyText}\n\nGere a mensagem de follow-up.`;
  }
}

const followUpTool = {
  name: 'send_follow_up',
  description: 'Envia uma mensagem de follow-up personalizada ao lead',
  input_schema: {
    type: 'object' as const,
    properties: {
      messageText: { type: 'string', description: 'Texto da mensagem de follow-up para enviar ao lead via WhatsApp' },
    },
    required: ['messageText'],
    additionalProperties: false,
  },
};

type AnthropicResponse = {
  content?: Array<
    | { type: 'text'; text: string }
    | { type: 'tool_use'; name: string; input: unknown }
  >;
};
