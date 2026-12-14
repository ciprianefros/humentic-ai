import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/client';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { createServer } from '../src/server.js';

const repoDir = fileURLToPath(new URL('../', import.meta.url));
const hookScript = path.join(repoDir, '.github/hooks/record-event.js');

function runHook(projectDir: string, hookEvent: string, event: object) {
    return spawnSync(process.execPath, [hookScript, hookEvent], {
        cwd: projectDir,
        input: JSON.stringify(event),
        encoding: 'utf8'
    });
}

test('records only the selected metadata for successful and failed Copilot events', async () => {
    const projectDir = await mkdtemp(path.join(os.tmpdir(), 'humentic-hook-test-'));

    try {
        const sensitiveEvent = {
            sessionId: 'session-123',
            timestamp: 1_798_000_000_000,
            cwd: projectDir,
            toolName: 'terminal',
            toolArgs: { command: 'echo API_KEY=private-value' },
            toolResult: { resultType: 'success', textResultForLlm: 'private command output' }
        };
        const success = runHook(projectDir, 'postToolUse', sensitiveEvent);
        assert.equal(success.status, 0, success.stderr);
        assert.equal(success.stdout, '{}');

        const failure = runHook(projectDir, 'postToolUseFailure', {
            ...sensitiveEvent,
            error: 'private failure output'
        });
        assert.equal(failure.status, 0, failure.stderr);
        assert.equal(failure.stdout, '{}');

        const log = await readFile(path.join(projectDir, '.humentic', 'copilot-events.jsonl'), 'utf8');
        assert.equal(log.includes('private-value'), false);
        assert.equal(log.includes('private command output'), false);
        assert.equal(log.includes('private failure output'), false);

        const [successRecord, failureRecord] = log.trim().split('\n').map(line => JSON.parse(line));
        assert.deepEqual(successRecord, {
            version: 1,
            hookEvent: 'postToolUse',
            sessionId: 'session-123',
            timestamp: new Date(sensitiveEvent.timestamp).toISOString(),
            toolName: 'terminal',
            toolOutcome: 'success'
        });
        assert.equal(failureRecord.hookEvent, 'postToolUseFailure');
        assert.equal(failureRecord.toolOutcome, 'failure');
    } finally {
        await rm(projectDir, { recursive: true, force: true });
    }
});

test('reports malformed hook input instead of writing a partial event', async () => {
    const projectDir = await mkdtemp(path.join(os.tmpdir(), 'humentic-hook-test-'));

    try {
        const result = runHook(projectDir, 'postToolUse', { toolName: 'terminal' });
        assert.notEqual(result.status, 0);
        assert.match(result.stderr, /sessionId/);
        await assert.rejects(readFile(path.join(projectDir, '.humentic', 'copilot-events.jsonl')), { code: 'ENOENT' });
    } finally {
        await rm(projectDir, { recursive: true, force: true });
    }
});

test('stops appending when the local event log reaches its size limit', async () => {
    const projectDir = await mkdtemp(path.join(os.tmpdir(), 'humentic-hook-test-'));

    try {
        const logPath = path.join(projectDir, '.humentic', 'copilot-events.jsonl');
        await mkdir(path.dirname(logPath), { recursive: true });
        await writeFile(logPath, 'x'.repeat(5 * 1024 * 1024));

        const result = runHook(projectDir, 'postToolUse', {
            sessionId: 'session-limit',
            timestamp: '2026-12-14T20:00:00.000Z',
            toolName: 'terminal'
        });
        assert.notEqual(result.status, 0);
        assert.match(result.stderr, /reached 5242880 bytes/);
        assert.equal((await readFile(logPath, 'utf8')).length, 5 * 1024 * 1024);
    } finally {
        await rm(projectDir, { recursive: true, force: true });
    }
});

test('lets the agent read recent sanitized events through MCP', async () => {
    const projectDir = await mkdtemp(path.join(os.tmpdir(), 'humentic-events-test-'));
    const handler = createMcpHandler(() => createServer(projectDir));
    const transport = new StreamableHTTPClientTransport(new URL('http://test.local/mcp'), {
        fetch: (url, init) => handler.fetch(new Request(url, init))
    });
    const client = new Client(
        { name: 'humentic-events-test-client', version: '1.0.0' },
        { versionNegotiation: { mode: 'auto' } }
    );

    try {
        const recorded = runHook(projectDir, 'postToolUse', {
            sessionId: 'session-456',
            timestamp: '2026-12-14T20:00:00.000Z',
            toolName: 'test_runner',
            cwd: projectDir,
            toolArgs: { testContent: 'never persist this input' },
            toolResult: { textResultForLlm: 'never persist this output' }
        });
        assert.equal(recorded.status, 0, recorded.stderr);
        await client.connect(transport);

        const result = await client.callTool({
            name: 'get_recent_agent_activity',
            arguments: { limit: 10 }
        });
        const responseText = result.content.find(block => block.type === 'text')?.text ?? '';
        assert.match(responseText, /session-456/);
        assert.match(responseText, /test_runner/);
        assert.match(responseText, /"toolOutcome": "success"/);
        assert.match(responseText, /does not prove a test passed/);
        assert.equal(responseText.includes('never persist this input'), false);
        assert.equal(responseText.includes('never persist this output'), false);
    } finally {
        await client.close();
        await handler.close();
        await rm(projectDir, { recursive: true, force: true });
    }
});
