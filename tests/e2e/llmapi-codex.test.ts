import { describe, expect, test } from 'vitest';
import { execa } from 'execa';
import { buildAnthropicTextResponse, startLlmApiServer, startMockAnthropicServer } from '../helpers/llmapi';

function buildEnv(baseUrl: string) {
  return {
    ...process.env,
    CODEX_BASE_URL: `${baseUrl}/v1`,
    CODEX_API_KEY: 'test',
    CODEX_MODEL: 'claude-3-haiku',
  };
}

describe('llmapi codex cli smoke test', () => {
  test('codex cli succeeds against the local llmapi endpoint', async () => {
    const anthropic = await startMockAnthropicServer({
      handler: (req, body, res) => {
        if (req.url?.endsWith('/messages')) {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(buildAnthropicTextResponse('PASS'));
          return;
        }
        res.writeHead(404);
        res.end();
      },
    });

    const llmapi = await startLlmApiServer({ anthropicBaseUrl: anthropic.baseUrl });

    try {
      const result = await execa(
        'yarn',
        ['tsx', 'packages/llmapi/scripts/codex-smoke.ts'],
        { env: buildEnv(llmapi.url), reject: false },
      );

      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain('codex-cli: PASS');
    } finally {
      await llmapi.stop();
      await anthropic.close();
    }
  });
});
