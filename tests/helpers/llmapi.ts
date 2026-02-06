import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { createLlmApiServer, type LlmApiServer } from '../../packages/llmapi/index';

export async function startMockAnthropicServer(options: {
  handler: (req: http.IncomingMessage, body: string, res: http.ServerResponse) => void;
}) {
  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
    }
    const body = Buffer.concat(chunks).toString('utf8');
    options.handler(req, body, res);
  });

  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind mock server');
  }
  const baseUrl = `http://127.0.0.1:${address.port}/v1`;

  return {
    baseUrl,
    close: async () => new Promise<void>(resolve => server.close(() => resolve())),
  };
}

export async function startLlmApiServer(options: {
  anthropicBaseUrl: string;
}): Promise<LlmApiServer & { url: string } > {
  const server = createLlmApiServer({
    anthropicBaseUrl: options.anthropicBaseUrl,
  });
  await server.start();
  const address = server.server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind llmapi server');
  }

  return {
    ...server,
    url: `http://127.0.0.1:${address.port}`,
  };
}

export function buildAnthropicTextResponse(text: string) {
  return JSON.stringify({
    id: `msg_${randomUUID()}`,
    type: 'message',
    role: 'assistant',
    content: [{ type: 'text', text }],
  });
}
