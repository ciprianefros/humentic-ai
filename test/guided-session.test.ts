import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/client';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { createServer } from '../src/server.js';

async function withTestServer(run: (client: Client, projectDir: string) => Promise<void>): Promise<void> {
    const projectDir = await mkdtemp(path.join(os.tmpdir(), 'humentic-guided-session-test-'));
    const handler = createMcpHandler(() => createServer(projectDir));
    const transport = new StreamableHTTPClientTransport(new URL('http://test.local/mcp'), {
        fetch: (url, init) => handler.fetch(new Request(url, init))
    });
    const client = new Client(
        { name: 'humentic-guided-session-test-client', version: '1.0.0' },
        {
            capabilities: { elicitation: { form: {} } },
            versionNegotiation: { mode: 'auto' }
        }
    );

    try {
        await client.connect(transport);
        await run(client, projectDir);
    } finally {
        await client.close();
        await handler.close();
        await rm(projectDir, { recursive: true, force: true });
    }
}

test('offers a user-invoked MCP prompt for starting a guided session', async () => {
    await withTestServer(async client => {
        const prompts = await client.listPrompts();
        assert.ok(prompts.prompts.some(prompt => prompt.name === 'guided_session'));

        const result = await client.getPrompt({ name: 'guided_session' });
        const promptText = result.messages
            .map(message => message.content.type === 'text' ? message.content.text : '')
            .join('\n');
        assert.match(promptText, /call `start_guided_session`/);
        assert.match(promptText, /Do not save the goal, mode, or debrief/);
    });
});

test('collects the goal and mode without persisting session details', async () => {
    await withTestServer(async (client, projectDir) => {
        client.setRequestHandler('elicitation/create', async request => {
            assert.equal(request.params.mode, 'form');
            const properties = request.params.requestedSchema.properties;
            assert.equal(properties.goal.type, 'string');
            assert.ok('enum' in properties.mode);
            if ('enum' in properties.mode) {
                assert.deepEqual(properties.mode.enum, ['Teach me', 'Collaborate', 'Keep interruptions low']);
            }
            return {
                action: 'accept',
                content: {
                    goal: 'Add a configuration page',
                    mode: 'Teach me'
                }
            };
        });

        const result = await client.callTool({
            name: 'start_guided_session',
            arguments: {}
        });
        const responseText = result.content.find(block => block.type === 'text')?.text ?? '';
        assert.notEqual(result.isError, true);
        assert.match(responseText, /Goal: Add a configuration page/);
        assert.match(responseText, /Mode: Teach me/);
        assert.match(responseText, /Explain one relevant concept/);
        assert.deepEqual(await readdir(projectDir), []);
    });
});

test('does not start or persist a session when the user cancels', async () => {
    await withTestServer(async (client, projectDir) => {
        client.setRequestHandler('elicitation/create', async () => ({ action: 'cancel' }));

        const result = await client.callTool({
            name: 'start_guided_session',
            arguments: {}
        });
        const responseText = result.content.find(block => block.type === 'text')?.text ?? '';
        assert.equal(result.isError, true);
        assert.match(responseText, /was not started/);
        assert.deepEqual(await readdir(projectDir), []);
    });
});

test('rejects invalid session details without persisting them', async () => {
    await withTestServer(async (client, projectDir) => {
        client.setRequestHandler('elicitation/create', async () => ({
            action: 'accept',
            content: {
                goal: 'Add a configuration page',
                mode: 'Surprise me'
            }
        }));

        const result = await client.callTool({
            name: 'start_guided_session',
            arguments: {}
        });
        const responseText = result.content.find(block => block.type === 'text')?.text ?? '';
        assert.equal(result.isError, true);
        assert.match(responseText, /invalid/);
        assert.deepEqual(await readdir(projectDir), []);
    });
});
