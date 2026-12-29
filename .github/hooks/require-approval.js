const MAX_INPUT_BYTES = 1024 * 1024;
const shellToolNames = new Set([
    'bash',
    'powershell',
    'terminal',
    'runInTerminal',
    'run_in_terminal',
    'shell'
]);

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

async function main() {
    const input = JSON.parse(await readStdin());
    if (typeof input.toolName !== 'string' || input.toolName.length === 0) {
        throw new Error('Expected a non-empty toolName in the preToolUse input.');
    }

    const output = shellToolNames.has(input.toolName)
        ? {
            permissionDecision: 'ask',
            permissionDecisionReason:
                'Review and approve this shell or terminal command in Copilot before it runs.'
        }
        : {};

    process.stdout.write(JSON.stringify(output));
}

main().catch(error => {
    console.error(`Humentic approval hook failed: ${error.message}`);
    process.exitCode = 1;
});
