import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { URL } from 'node:url';

export type AnthropicContentBlock =
  | { type: 'text'; text: string; cache_control?: CacheControl }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
  | { type: 'tool_result'; tool_use_id: string; content: string };

export type AnthropicMessage = {
  role: 'user' | 'assistant';
  content: AnthropicContentBlock[];
};

export type CacheControl = { type: 'ephemeral'; ttl?: string };

export type ResponseInputItem =
  | { type: 'input_text'; text: string }
  | { role: 'user' | 'assistant' | 'system'; content: string }
  | { type: 'tool_result'; tool_use_id: string; content: string }
  | { type: 'tool_result'; tool_call_id?: string; output?: string; content?: string };

export type ResponseRequest = {
  model: string;
  input?: string | ResponseInputItem[];
  previous_response_id?: string | null;
  stream?: boolean;
  tools?: Array<{ name: string; description?: string; input_schema?: Record<string, unknown> }>;
  max_output_tokens?: number;
  cache?: { ttl?: string };
};

export type ResponseOutputItem = {
  id: string;
  type: 'message';
  role: 'assistant';
  content: Array<{ type: 'output_text'; text: string }>;
};

export type ResponseObject = {
  id: string;
  object: 'response';
  created: number;
  model: string;
  output: ResponseOutputItem[];
};

export type ResponseSnapshot = {
  id: string;
  created: number;
  model: string;
  system?: string;
  messages: AnthropicMessage[];
  tools?: ResponseRequest['tools'];
};

export type StateStore = {
  get(id: string): Promise<ResponseSnapshot | null>;
  set(snapshot: ResponseSnapshot): Promise<void>;
  delete(id: string): Promise<void>;
};

export type LlmApiConfig = {
  host?: string;
  port?: number;
  anthropicApiKey?: string;
  anthropicBaseUrl?: string;
  anthropicVersion?: string;
  store?: StateStore;
  defaultMaxTokens?: number;
  cacheTtl?: string;
};

export type LlmApiServer = {
  server: http.Server;
  start: () => Promise<void>;
  stop: () => Promise<void>;
};

export function createInMemoryStateStore(options?: { ttlMs?: number }): StateStore {
  const ttlMs = options?.ttlMs ?? 10 * 60 * 1000;
  const entries = new Map<string, { snapshot: ResponseSnapshot; expiresAt: number }>();

  return {
    async get(id: string) {
      const entry = entries.get(id);
      if (!entry) {
        return null;
      }
      if (Date.now() > entry.expiresAt) {
        entries.delete(id);
        return null;
      }
      return entry.snapshot;
    },
    async set(snapshot: ResponseSnapshot) {
      entries.set(snapshot.id, { snapshot, expiresAt: Date.now() + ttlMs });
    },
    async delete(id: string) {
      entries.delete(id);
    },
  };
}

export function createLlmApiServer(config: LlmApiConfig = {}): LlmApiServer {
  const store = config.store ?? createInMemoryStateStore();
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);

    if (req.method === 'POST' && url.pathname === '/v1/responses') {
      const body = await readJsonBody<ResponseRequest>(req, res);
      if (!body) {
        return;
      }
      await handleCreateResponse({
        req,
        res,
        body,
        store,
        config,
      });
      return;
    }

    if (req.method === 'GET' && url.pathname.startsWith('/v1/responses/')) {
      const id = url.pathname.replace('/v1/responses/', '');
      const snapshot = await store.get(id);
      if (!snapshot) {
        respondJson(res, 404, { error: { message: 'response_not_found' } });
        return;
      }
      respondJson(res, 200, snapshotToResponse(snapshot));
      return;
    }

    if (req.method === 'DELETE' && url.pathname.startsWith('/v1/responses/')) {
      const id = url.pathname.replace('/v1/responses/', '');
      await store.delete(id);
      respondJson(res, 200, { id, deleted: true, object: 'response' });
      return;
    }

    respondJson(res, 404, { error: { message: 'not_found' } });
  });

  return {
    server,
    start: async () =>
      new Promise(resolve => {
        server.listen(config.port ?? 0, config.host ?? '127.0.0.1', resolve);
      }),
    stop: async () => new Promise(resolve => server.close(resolve)),
  };
}

function snapshotToResponse(snapshot: ResponseSnapshot): ResponseObject {
  const assistantMessage = snapshot.messages.findLast(message => message.role === 'assistant');
  const text = extractTextFromMessage(assistantMessage ?? null);
  return {
    id: snapshot.id,
    object: 'response',
    created: snapshot.created,
    model: snapshot.model,
    output: text
      ? [
          {
            id: `msg_${snapshot.id}`,
            type: 'message',
            role: 'assistant',
            content: [{ type: 'output_text', text }],
          },
        ]
      : [],
  };
}

function extractTextFromMessage(message: AnthropicMessage | null): string {
  if (!message) {
    return '';
  }
  return message.content
    .filter(block => block.type === 'text')
    .map(block => block.text)
    .join('');
}

async function handleCreateResponse({
  req,
  res,
  body,
  store,
  config,
}: {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  body: ResponseRequest;
  store: StateStore;
  config: LlmApiConfig;
}) {
  if (!body.model) {
    respondJson(res, 400, { error: { message: 'model_required' } });
    return;
  }

  const previous = body.previous_response_id
    ? await store.get(body.previous_response_id)
    : null;
  const { system, messages } = normalizeInput(body.input);
  const mergedSystem = mergeSystem(previous?.system, system);
  const mergedMessages = [...(previous?.messages ?? []), ...messages];

  const responseId = randomUUID();
  const created = Math.floor(Date.now() / 1000);

  const anthropicPayload = buildAnthropicPayload({
    model: body.model,
    system: mergedSystem,
    messages: mergedMessages,
    tools: body.tools ?? previous?.tools,
    maxTokens: body.max_output_tokens ?? config.defaultMaxTokens ?? 512,
    cacheTtl: body.cache?.ttl ?? config.cacheTtl,
    stream: Boolean(body.stream),
  });

  if (body.stream) {
    await streamAnthropicToResponses({
      res,
      responseId,
      created,
      model: body.model,
      payload: anthropicPayload,
      store,
      snapshotBase: {
        id: responseId,
        created,
        model: body.model,
        system: mergedSystem,
        messages: mergedMessages,
        tools: body.tools ?? previous?.tools,
      },
      config,
    });
    return;
  }

  const anthropicResponse = await callAnthropic({
    payload: anthropicPayload,
    config,
  });

  if (!anthropicResponse.ok) {
    respondJson(res, anthropicResponse.status, {
      error: { message: anthropicResponse.message ?? 'upstream_error' },
    });
    return;
  }

  const assistantMessage = anthropicResponse.message;
  const storedSnapshot: ResponseSnapshot = {
    id: responseId,
    created,
    model: body.model,
    system: mergedSystem,
    messages: [...mergedMessages, assistantMessage],
    tools: body.tools ?? previous?.tools,
  };
  await store.set(storedSnapshot);

  respondJson(res, 200, snapshotToResponse(storedSnapshot));
}

function mergeSystem(existing: string | undefined, incoming: string | undefined): string | undefined {
  if (existing && incoming) {
    return `${existing}\n${incoming}`;
  }
  return incoming ?? existing;
}

function normalizeInput(input: ResponseRequest['input']): { system?: string; messages: AnthropicMessage[] } {
  if (!input) {
    return { messages: [] };
  }
  if (typeof input === 'string') {
    return {
      messages: [
        {
          role: 'user',
          content: [{ type: 'text', text: input }],
        },
      ],
    };
  }

  const systemParts: string[] = [];
  const messages: AnthropicMessage[] = [];

  for (const item of input) {
    if ('role' in item) {
      if (item.role === 'system') {
        systemParts.push(item.content);
        continue;
      }
      messages.push({
        role: item.role,
        content: [{ type: 'text', text: item.content }],
      });
      continue;
    }

    if (item.type === 'input_text') {
      messages.push({
        role: 'user',
        content: [{ type: 'text', text: item.text }],
      });
      continue;
    }

    if (item.type === 'tool_result') {
      const content = item.content ?? item.output ?? '';
      messages.push({
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: item.tool_use_id ?? item.tool_call_id ?? 'tool_result',
            content,
          },
        ],
      });
    }
  }

  return {
    system: systemParts.length ? systemParts.join('\n') : undefined,
    messages,
  };
}

function buildAnthropicPayload({
  model,
  system,
  messages,
  tools,
  maxTokens,
  cacheTtl,
  stream,
}: {
  model: string;
  system?: string;
  messages: AnthropicMessage[];
  tools?: ResponseRequest['tools'];
  maxTokens: number;
  cacheTtl?: string;
  stream: boolean;
}) {
  const payload: Record<string, unknown> = {
    model,
    messages,
    max_tokens: maxTokens,
    stream,
  };

  if (system) {
    payload.system = cacheTtl
      ? [{ type: 'text', text: system, cache_control: { type: 'ephemeral', ttl: cacheTtl } }]
      : system;
  }

  if (tools?.length) {
    payload.tools = tools.map(tool => ({
      name: tool.name,
      description: tool.description,
      input_schema: tool.input_schema ?? {},
    }));
  }

  return payload;
}

async function callAnthropic({
  payload,
  config,
}: {
  payload: Record<string, unknown>;
  config: LlmApiConfig;
}): Promise<
  | { ok: true; status: number; message: AnthropicMessage }
  | { ok: false; status: number; message?: string }
> {
  const baseUrl = config.anthropicBaseUrl ?? 'https://api.anthropic.com/v1';
  const response = await fetch(`${baseUrl}/messages`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': config.anthropicApiKey ?? 'test',
      'anthropic-version': config.anthropicVersion ?? '2023-06-01',
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const text = await response.text();
    return { ok: false, status: response.status, message: text };
  }

  const data = (await response.json()) as {
    content?: Array<{ type: string; text?: string; id?: string; name?: string; input?: Record<string, unknown> }>;
  };

  const content: AnthropicContentBlock[] = [];
  for (const block of data.content ?? []) {
    if (block.type === 'text' && block.text) {
      content.push({ type: 'text', text: block.text });
    }
    if (block.type === 'tool_use' && block.id && block.name) {
      content.push({ type: 'tool_use', id: block.id, name: block.name, input: block.input ?? {} });
    }
  }

  return {
    ok: true,
    status: response.status,
    message: { role: 'assistant', content },
  };
}

async function streamAnthropicToResponses({
  res,
  responseId,
  created,
  model,
  payload,
  store,
  snapshotBase,
  config,
}: {
  res: http.ServerResponse;
  responseId: string;
  created: number;
  model: string;
  payload: Record<string, unknown>;
  store: StateStore;
  snapshotBase: ResponseSnapshot;
  config: LlmApiConfig;
}) {
  const baseUrl = config.anthropicBaseUrl ?? 'https://api.anthropic.com/v1';
  const upstream = await fetch(`${baseUrl}/messages`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': config.anthropicApiKey ?? 'test',
      'anthropic-version': config.anthropicVersion ?? '2023-06-01',
      accept: 'text/event-stream',
    },
    body: JSON.stringify({ ...payload, stream: true }),
  });

  if (!upstream.ok || !upstream.body) {
    const text = await upstream.text();
    respondJson(res, upstream.status || 500, { error: { message: text || 'upstream_error' } });
    return;
  }

  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
  });

  writeSse(res, 'response.created', {
    id: responseId,
    object: 'response',
    created,
    model,
  });

  const reader = upstream.body.getReader();
  let buffer = '';
  let assistantText = '';

  while (true) {
    const { value, done } = await reader.read();
    if (done) {
      break;
    }
    buffer += new TextDecoder().decode(value, { stream: true });
    const parts = buffer.split('\n\n');
    buffer = parts.pop() ?? '';

    for (const part of parts) {
      const event = parseSseEvent(part);
      if (!event) {
        continue;
      }
      if (event.event === 'content_block_delta') {
        const deltaText = extractAnthropicTextDelta(event.data);
        if (deltaText) {
          assistantText += deltaText;
          writeSse(res, 'response.output_text.delta', {
            id: responseId,
            delta: deltaText,
          });
        }
      }
      if (event.event === 'message_stop') {
        writeSse(res, 'response.completed', {
          id: responseId,
          object: 'response',
          created,
          model,
        });
      }
    }
  }

  const storedSnapshot: ResponseSnapshot = {
    ...snapshotBase,
    messages: [
      ...snapshotBase.messages,
      { role: 'assistant', content: assistantText ? [{ type: 'text', text: assistantText }] : [] },
    ],
  };
  await store.set(storedSnapshot);

  res.end();
}

function parseSseEvent(chunk: string): { event: string; data: string } | null {
  const lines = chunk.split('\n');
  let event = '';
  let data = '';
  for (const line of lines) {
    if (line.startsWith('event:')) {
      event = line.replace('event:', '').trim();
    }
    if (line.startsWith('data:')) {
      data += line.replace('data:', '').trim();
    }
  }
  if (!event) {
    return null;
  }
  return { event, data };
}

function extractAnthropicTextDelta(data: string): string {
  try {
    const parsed = JSON.parse(data) as { delta?: { type?: string; text?: string } };
    if (parsed.delta?.type === 'text_delta' && parsed.delta.text) {
      return parsed.delta.text;
    }
    return '';
  } catch {
    return '';
  }
}

function writeSse(res: http.ServerResponse, event: string, data: Record<string, unknown>) {
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

async function readJsonBody<T>(
  req: http.IncomingMessage,
  res: http.ServerResponse,
): Promise<T | null> {
  try {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
    }
    const raw = Buffer.concat(chunks).toString('utf8');
    return raw ? (JSON.parse(raw) as T) : ({} as T);
  } catch {
    respondJson(res, 400, { error: { message: 'invalid_json' } });
    return null;
  }
}

function respondJson(res: http.ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(data));
}

export const _test = {
  normalizeInput,
  buildAnthropicPayload,
  snapshotToResponse,
};
