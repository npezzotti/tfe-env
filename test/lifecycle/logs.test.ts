import { afterEach, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";

import { logsTfeEnv } from "../../src/lifecycle/logs.js";
import { containerState, stubContainerInspect, stubDockerDial, stubDockerPing } from "../helpers/docker.js";
import { ENV_OVERRIDE_VARS, XDG_VARS, isolateEnv } from "../helpers/env.js";
import { silentLogger } from "../helpers/logger.js";
import { writeEnvState } from "../helpers/state.js";
import { TailBuffer } from "../../src/util/output.js";

describe('logsTfeEnv', () => {
    let dir: string;
    let restoreEnv: () => void;

    beforeEach(() => {
        restoreEnv = isolateEnv([...ENV_OVERRIDE_VARS, ...XDG_VARS]);
        dir = mkdtempSync(join(tmpdir(), 'tfe-env-logs-test-'));
        process.env.XDG_STATE_HOME = join(dir, 'state');
        stubDockerPing();
    });

    afterEach(() => {
        mock.restoreAll();
        restoreEnv();
        rmSync(dir, { recursive: true, force: true });
    });

    it('rejects when no environment state exists', async () => {
        await assert.rejects(
            logsTfeEnv({ follow: false, sink: { stdout: new TailBuffer(), stderr: new TailBuffer() } }, silentLogger),
            /environment is not running/,
        );
    });

    it('rejects when since is not earlier than until', async () => {
        writeEnvState('running');
        await assert.rejects(
            logsTfeEnv({
                follow: false,
                since: '1h',
                until: '2h',
                sink: { stdout: new TailBuffer(), stderr: new TailBuffer() },
            }, silentLogger),
            /since must be earlier than until/,
        );
    });

    it('throws then Docker is not running', async () => {
        writeEnvState('running');
        stubDockerPing(new Error('connect ENOENT'));
        await assert.rejects(logsTfeEnv({ 
            follow: false, 
            sink: { stdout: new TailBuffer(), stderr: new TailBuffer() } 
        }, silentLogger), /Docker does not appear to be running/);
    });

    it('streams container logs into the sink', async () => {
        writeEnvState('running');
        stubContainerInspect(async () => ({
            Id: 'container-id',
            Config: { Tty: false },
            ...containerState('running'),
        }));
        stubDockerDial(Readable.from([
            Buffer.concat([Buffer.from([1, 0, 0, 0, 0, 0, 0, 11]), Buffer.from('stdout log\n')]),
            Buffer.concat([Buffer.from([2, 0, 0, 0, 0, 0, 0, 11]), Buffer.from('stderr log\n')]),
        ]));

        const stdout = new TailBuffer();
        const stderr = new TailBuffer();
        await logsTfeEnv({
            follow: false,
            tail: 100,
            sink: { stdout, stderr },
            signal: new AbortController().signal,
        }, silentLogger);

        assert.equal(stdout.text(), 'stdout log\n');
        assert.equal(stderr.text(), 'stderr log\n');
    });
});
