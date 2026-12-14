import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/client';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { createServer } from '../src/server.js';

const toolArguments = {
    question: 'Where should the app store sign-in details?',
    context: 'Users need to sign in to access their saved projects.',
    options: [
        'Use a hosted sign-in service: less maintenance, but depends on another provider.',
        'Build sign-in ourselves: more control, but more security work to maintain.'
    ]
};

const predictionArguments = {
    question: 'Which product change is more likely to help a new user find value quickly?',
    options: [
        'A guided onboarding checklist.',
        'More search filters for existing content.'
    ],
    expectedAnswer: 'A guided onboarding checklist.',
    explanation: 'A checklist can show first-time users the next useful step before they have enough content for search to help.',
    basis: 'Reasoned from the stated audience of first-time users; this is a product hypothesis, not measured user research.'
};

async function withTestServer(
    run: (client: Client, projectDir: string) => Promise<void>,
    supportsElicitation = true
): Promise<void> {
    const projectDir = await mkdtemp(path.join(os.tmpdir(), 'humentic-test-'));
    const handler = createMcpHandler(() => createServer(projectDir));
    const transport = new StreamableHTTPClientTransport(new URL('http://test.local/mcp'), {
        fetch: (url, init) => handler.fetch(new Request(url, init))
    });
    const client = new Client(
        { name: 'humentic-test-client', version: '1.0.0' },
        {
            ...(supportsElicitation ? { capabilities: { elicitation: { form: {} } } } : {}),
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

test('asks the host user and saves the accepted decision locally', async () => {
    await withTestServer(async (client, projectDir) => {
        client.setRequestHandler('elicitation/create', async request => {
            assert.equal(request.params.mode, 'form');
            assert.equal(request.params.message, `${toolArguments.question}\n\nContext: ${toolArguments.context}`);
            const choice = request.params.requestedSchema.properties.choice;
            assert.equal(choice.type, 'string');
            assert.ok('enum' in choice);
            if ('enum' in choice) {
                assert.deepEqual(choice.enum, toolArguments.options);
            }
            return {
                action: 'accept',
                content: {
                    choice: toolArguments.options[0],
                    rationale: 'I want to avoid maintaining authentication code.'
                }
            };
        });

        const result = await client.callTool({
            name: 'ask_user_for_decision',
            arguments: toolArguments
        });
        const responseText = result.content.find(block => block.type === 'text')?.text ?? '';
        assert.notEqual(result.isError, true);
        assert.match(responseText, /Recorded your choice: Use a hosted sign-in service/);
        assert.match(responseText, /Decision ID: [0-9a-f-]{36}/);

        const saved = await readFile(path.join(projectDir, '.humentic', 'decisions.jsonl'), 'utf8');
        const [record] = saved.trim().split('\n').map(line => JSON.parse(line));
        assert.equal(record.choice, toolArguments.options[0]);
        assert.equal(record.rationale, 'I want to avoid maintaining authentication code.');
        assert.deepEqual(record.options, toolArguments.options);
    });
});

test('does not save a decision when the user declines', async () => {
    await withTestServer(async (client, projectDir) => {
        client.setRequestHandler('elicitation/create', async () => ({ action: 'decline' }));

        const result = await client.callTool({
            name: 'ask_user_for_decision',
            arguments: toolArguments
        });
        const responseText = result.content.find(block => block.type === 'text')?.text ?? '';
        assert.equal(result.isError, true);
        assert.match(responseText, /No choice was recorded/);
        await assert.rejects(readFile(path.join(projectDir, '.humentic', 'decisions.jsonl')), { code: 'ENOENT' });
    });
});

test('reports when the client does not support form elicitation', async () => {
    await withTestServer(async (client, projectDir) => {
        await assert.rejects(
            client.callTool({
                name: 'ask_user_for_decision',
                arguments: toolArguments
            }),
            /capabilities do not declare the required capability/
        );
        await assert.rejects(readFile(path.join(projectDir, '.humentic', 'decisions.jsonl')), { code: 'ENOENT' });
    }, false);
});

test('asks for a prediction first, then reveals and records the agent-provided explanation', async () => {
    await withTestServer(async (client, projectDir) => {
        client.setRequestHandler('elicitation/create', async request => {
            assert.equal(request.params.mode, 'form');
            assert.equal(request.params.message, predictionArguments.question);
            assert.equal(request.params.message.includes(predictionArguments.expectedAnswer), false);
            const prediction = request.params.requestedSchema.properties.prediction;
            assert.equal(prediction.type, 'string');
            assert.ok('enum' in prediction);
            if ('enum' in prediction) {
                assert.deepEqual(prediction.enum, predictionArguments.options);
            }
            return {
                action: 'accept',
                content: {
                    prediction: predictionArguments.options[0],
                    rationale: 'New users may not know what to search for yet.'
                }
            };
        });

        const result = await client.callTool({
            name: 'ask_user_to_predict',
            arguments: predictionArguments
        });
        const responseText = result.content.find(block => block.type === 'text')?.text ?? '';
        assert.notEqual(result.isError, true);
        assert.match(responseText, /Your prediction matched the expected answer/);
        assert.match(responseText, new RegExp(predictionArguments.explanation));
        assert.match(responseText, /has not independently verified/);

        const saved = await readFile(path.join(projectDir, '.humentic', 'predictions.jsonl'), 'utf8');
        const [record] = saved.trim().split('\n').map(line => JSON.parse(line));
        assert.equal(record.prediction, predictionArguments.options[0]);
        assert.equal(record.expectedAnswer, predictionArguments.expectedAnswer);
        assert.equal(record.isCorrect, true);
        assert.equal(record.rationale, 'New users may not know what to search for yet.');
        assert.equal(record.basis, predictionArguments.basis);
    });
});

test('does not save a prediction when the user declines', async () => {
    await withTestServer(async (client, projectDir) => {
        client.setRequestHandler('elicitation/create', async () => ({ action: 'decline' }));

        const result = await client.callTool({
            name: 'ask_user_to_predict',
            arguments: predictionArguments
        });
        const responseText = result.content.find(block => block.type === 'text')?.text ?? '';
        assert.equal(result.isError, true);
        assert.match(responseText, /No prediction was recorded/);
        await assert.rejects(readFile(path.join(projectDir, '.humentic', 'predictions.jsonl')), { code: 'ENOENT' });
    });
});

test('rejects a prediction whose expected answer is not one of its options', async () => {
    await withTestServer(async (client, projectDir) => {
        const result = await client.callTool({
            name: 'ask_user_to_predict',
            arguments: {
                ...predictionArguments,
                expectedAnswer: 'An answer that was not offered.'
            }
        });
        assert.equal(result.isError, true);
        await assert.rejects(readFile(path.join(projectDir, '.humentic', 'predictions.jsonl')), { code: 'ENOENT' });
    });
});
