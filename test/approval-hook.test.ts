import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const repoDir = fileURLToPath(new URL('../', import.meta.url));
const hookConfigPath = path.join(repoDir, '.github/hooks/humentic.json');
const hookScript = path.join(repoDir, '.github/hooks/require-approval.js');

function runHook(input: string) {
    return spawnSync(process.execPath, [hookScript], {
        cwd: repoDir,
        input,
        encoding: 'utf8'
    });
}

test('asks for approval before recognized shell and terminal tools without exposing arguments', async () => {
    const config = JSON.parse(await readFile(hookConfigPath, 'utf8'));
    const hook = config.hooks.preToolUse[0];
    const matcher = new RegExp(`^(?:${hook.matcher})$`);
    const command = 'echo private-command-value';

    assert.equal(matcher.test('bash'), true);
    const result = runHook(JSON.stringify({
        toolName: 'bash',
        toolArgs: { command }
    }));

    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), {
        permissionDecision: 'ask',
        permissionDecisionReason:
            'Review and approve this shell or terminal command in Copilot before it runs.'
    });
    assert.equal(result.stdout.includes(command), false);
});

test('does not request approval for non-shell tools', () => {
    const result = runHook(JSON.stringify({
        toolName: 'view',
        toolArgs: { path: 'README.md' }
    }));

    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), {});
});

test('fails closed when the pre-tool input is malformed', () => {
    const result = runHook('{"toolArgs":{}}');

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /toolName/);
    assert.equal(result.stdout, '');
});
