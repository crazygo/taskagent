import { describe, expect, test } from 'vitest';
import { _test } from '../../packages/llmapi/index';

const { normalizeInput, buildAnthropicPayload } = _test;

describe('llmapi translator', () => {
  test('splits system and user content', () => {
    const result = normalizeInput([
      { role: 'system', content: 'System rules' },
      { role: 'user', content: 'Hello' },
    ]);

    expect(result.system).toBe('System rules');
    expect(result.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'Hello' }] },
    ]);
  });

  test('maps tool_result items into anthropic blocks', () => {
    const result = normalizeInput([
      { type: 'tool_result', tool_use_id: 'tool_1', content: 'Tool output' },
    ]);

    expect(result.messages).toEqual([
      {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 'tool_1', content: 'Tool output' },
        ],
      },
    ]);
  });

  test('adds cache control to system blocks when configured', () => {
    const payload = buildAnthropicPayload({
      model: 'claude-3-haiku',
      system: 'Stable context',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Hi' }] }],
      maxTokens: 256,
      cacheTtl: '5m',
      stream: false,
    });

    expect(payload.system).toEqual([
      {
        type: 'text',
        text: 'Stable context',
        cache_control: { type: 'ephemeral', ttl: '5m' },
      },
    ]);
  });
});
