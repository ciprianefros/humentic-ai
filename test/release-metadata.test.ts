import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const repoDir = fileURLToPath(new URL('../', import.meta.url));

test('keeps MCP Registry metadata aligned with the npm package', async () => {
    const [packageJson, serverJson] = await Promise.all([
        readFile(path.join(repoDir, 'package.json'), 'utf8').then(JSON.parse),
        readFile(path.join(repoDir, 'server.json'), 'utf8').then(JSON.parse)
    ]);

    assert.equal(packageJson.private, undefined);
    assert.equal(serverJson.name, packageJson.mcpName);
    assert.equal(serverJson.version, packageJson.version);
    assert.equal(serverJson.packages[0].identifier, packageJson.name);
    assert.equal(serverJson.packages[0].version, packageJson.version);
    assert.equal(serverJson.packages[0].transport.type, 'stdio');
    assert.ok(serverJson.description.length <= 100);
});
