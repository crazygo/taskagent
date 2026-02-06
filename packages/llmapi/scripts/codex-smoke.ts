import OpenAI from 'openai';

async function main() {
  const baseURL = process.env.CODEX_BASE_URL;
  if (!baseURL) {
    process.stderr.write('CODEX_BASE_URL is required\n');
    process.exit(1);
  }

  const client = new OpenAI({
    apiKey: process.env.CODEX_API_KEY ?? 'test',
    baseURL,
  });

  const response = await client.responses.create({
    model: process.env.CODEX_MODEL ?? 'claude-3-haiku',
    input: 'Say [PASS] and nothing else.',
  });

  const text = response.output
    .flatMap(item => (item.type === 'message' ? item.content : []))
    .filter(block => block.type === 'output_text')
    .map(block => block.text)
    .join('');

  if (text.includes('PASS')) {
    process.stdout.write(`codex-cli: ${text}\n`);
    process.exit(0);
  }

  process.stderr.write(`codex-cli: unexpected response ${text}\n`);
  process.exit(1);
}

main().catch(error => {
  process.stderr.write(`codex-cli: ${String(error)}\n`);
  process.exit(1);
});
