import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import {
  buildAnthropicTextResponse,
  startLlmApiServer,
  startMockAnthropicServer,
} from '../helpers/llmapi';

let closeAnthropic: (() => Promise<void>) | null = null;
let closeLlmapi: (() => Promise<void>) | null = null;
let llmapiUrl = '';

beforeEach(async () => {
  const anthropic = await startMockAnthropicServer({
    handler: (req, body, res) => {
      if (req.url?.endsWith('/messages')) {
        const payload = JSON.parse(body) as { stream?: boolean };
        if (payload.stream) {
          res.writeHead(200, { 'content-type': 'text/event-stream' });
          res.write('event: message_start\n');
          res.write('data: {"type":"message_start"}\n\n');
          res.write('event: content_block_delta\n');
          res.write('data: {"delta":{"type":"text_delta","text":"Hello"}}\n\n');
          res.write('event: message_stop\n');
          res.write('data: {"type":"message_stop"}\n\n');
          res.end();
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(buildAnthropicTextResponse('Hello'));
        return;
      }
      res.writeHead(404);
      res.end();
    },
  });

  const llmapi = await startLlmApiServer({ anthropicBaseUrl: anthropic.baseUrl });

  llmapiUrl = llmapi.url;
  closeAnthropic = anthropic.close;
  closeLlmapi = llmapi.stop;
});

afterEach(async () => {
  if (closeLlmapi) {
    await closeLlmapi();
  }
  if (closeAnthropic) {
    await closeAnthropic();
  }
});

describe('llmapi responses endpoint', () => {
  test('returns a response payload for non-streaming requests', async () => {
    const response = await fetch(`${llmapiUrl}/v1/responses`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'claude-3-haiku', input: 'Hi there' }),
    });

    expect(response.status).toBe(200);
    const json = await response.json();
    const text = json.output
      .flatMap((item: { type: string; content: Array<{ type: string; text: string }> }) =>
        item.type === 'message' ? item.content : [],
      )
      .filter((block: { type: string }) => block.type === 'output_text')
      .map((block: { text: string }) => block.text)
      .join('');

    expect(text).toContain('Hello');
  });

  test('streams response events for streaming requests', async () => {
    const response = await fetch(`${llmapiUrl}/v1/responses`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'claude-3-haiku', input: 'Hi there', stream: true }),
    });

    expect(response.status).toBe(200);
    const raw = await response.text();
    const events = raw
      .split('\n\n')
      .filter(Boolean)
      .map(chunk => chunk.split('\n').find(line => line.startsWith('event:')))
      .filter(Boolean);

    expect(events).toEqual([
      'event: response.created',
      'event: response.output_text.delta',
      'event: response.completed',
    ]);
  });
});
