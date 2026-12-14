import { appendFile, chmod, mkdir, stat } from 'node:fs/promises';
import path from 'node:path';

const MAX_INPUT_BYTES = 1024 * 1024;
const MAX_LOG_BYTES = 5 * 1024 * 1024;
const allowedHookEvents = new Set(['postToolUse', 'postToolUseFailure']);

async function readStdin() {
    const chunks = [];
    let size = 0;

    for await (const chunk of process.stdin) {
        size += chunk.length;
        if (size > MAX_INPUT_BYTES) {
            throw new Error(`Hook input exceeds the ${MAX_INPUT_BYTES}-byte limit.`);
        }
        chunks.push(chunk);
    }

    return Buffer.concat(chunks).toString('utf8');
}

function requireString(value, name, maxLength) {
    if (typeof value !== 'string' || value.length === 0 || value.length > maxLength) {
        throw new Error(`Expected ${name} to be a non-empty string of at most ${maxLength} characters.`);
    }
    return value;
}

function normalizeTimestamp(value) {
    const timestamp = typeof value === 'number' || typeof value === 'string'
        ? new Date(value)
        : new Date(Number.NaN);

    if (Number.isNaN(timestamp.getTime())) {
        throw new Error('Expected timestamp to be a valid Unix-millisecond number or date string.');
    }

    return timestamp.toISOString();
}

async function main() {
    const hookEvent = process.argv[2];
    if (!allowedHookEvents.has(hookEvent)) {
        throw new Error('Expected hook event argument postToolUse or postToolUseFailure.');
    }

    const input = JSON.parse(await readStdin());
    const record = {
        version: 1,
        hookEvent,
        sessionId: requireString(input.sessionId, 'sessionId', 256),
        timestamp: normalizeTimestamp(input.timestamp),
        toolName: requireString(input.toolName, 'toolName', 256),
        toolOutcome: hookEvent === 'postToolUse' ? 'success' : 'failure'
    };

    const dataDir = path.join(process.cwd(), '.humentic');
    await mkdir(dataDir, { recursive: true, mode: 0o700 });
    await chmod(dataDir, 0o700);
    const logPath = path.join(dataDir, 'copilot-events.jsonl');
    const line = `${JSON.stringify(record)}\n`;
    let existingSize = 0;
    try {
        existingSize = (await stat(logPath)).size;
    } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
            throw error;
        }
    }
    if (existingSize + Buffer.byteLength(line) > MAX_LOG_BYTES) {
        throw new Error(`Copilot event log reached ${MAX_LOG_BYTES} bytes. Remove ${logPath} to start a fresh log.`);
    }

    await appendFile(logPath, line, { encoding: 'utf8', mode: 0o600 });
    await chmod(logPath, 0o600);

    process.stdout.write('{}');
}

main().catch(error => {
    console.error(`Humentic Copilot hook failed: ${error.message}`);
    process.exitCode = 1;
});
