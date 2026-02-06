import { describe, expect, test } from 'vitest';
import { createInMemoryStateStore, type ResponseSnapshot } from '../../packages/llmapi/index';

function buildSnapshot(id: string): ResponseSnapshot {
  return {
    id,
    created: 123,
    model: 'claude-3-haiku',
    messages: [{ role: 'assistant', content: [{ type: 'text', text: 'hello' }] }],
  };
}

describe('llmapi state store', () => {
  test('returns stored snapshots before TTL expiry', async () => {
    const store = createInMemoryStateStore({ ttlMs: 50 });
    const snapshot = buildSnapshot('resp_1');
    await store.set(snapshot);

    const result = await store.get('resp_1');
    expect(result).toEqual(snapshot);
  });

  test('expires snapshots after TTL', async () => {
    const store = createInMemoryStateStore({ ttlMs: 10 });
    await store.set(buildSnapshot('resp_2'));

    await new Promise(resolve => setTimeout(resolve, 20));
    const result = await store.get('resp_2');
    expect(result).toBeNull();
  });

  test('deletes snapshots explicitly', async () => {
    const store = createInMemoryStateStore();
    await store.set(buildSnapshot('resp_3'));

    await store.delete('resp_3');
    const result = await store.get('resp_3');
    expect(result).toBeNull();
  });
});
