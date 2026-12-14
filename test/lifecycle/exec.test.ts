import { describe, beforeEach, afterEach, it, mock } from "node:test";
import { ENV_OVERRIDE_VARS, isolateEnv, XDG_VARS } from "../helpers/env.js";
import { containerState, fakeExec, stubContainerExec, stubContainerInspect, stubDockerPing } from "../helpers/docker.js";
import { join } from "path";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { execTfeContainer } from "../../src/lifecycle/exec.js";
import assert from "assert";
import { silentLogger } from "../helpers/logger.js";
import { resetState } from "../../src/state/store.js";
import { writeEnvState } from "../helpers/state.js";
import { TailBuffer } from "../../src/util/output.js";

describe('execTfeContainer', () => {
    let dir: string;
    let restoreEnv: () => void;

    beforeEach(() => {
        restoreEnv = isolateEnv([...ENV_OVERRIDE_VARS, ...XDG_VARS]);
        dir = mkdtempSync(join(tmpdir(), 'tfe-env-exec-test-'));
        process.env.XDG_STATE_HOME = dir
        stubDockerPing();
        writeEnvState();
    });

    afterEach(() => {
        mock.restoreAll();
        restoreEnv();
        rmSync(dir, { recursive: true, force: true });

    });

    it('rejects with no command', async () => {
        await assert.rejects(execTfeContainer([], {}, silentLogger), /No command provided/);
    });

    it('rejects with no env state', async () => {
        resetState();
        await assert.rejects(execTfeContainer(['ls'], {}, silentLogger), /environment does not exist/);
    });

    it('rejects when docker is down', async () => {
        stubDockerPing(new Error('connect ENOENT'));
        await assert.rejects(execTfeContainer(['ls'], {}, silentLogger), /Docker does not appear to be running/);
    });

    it('rejects when container is missing', async () => {
        stubContainerInspect(async () => {
            throw Object.assign(new Error('no such container'), { statusCode: 404 });
        });
        await assert.rejects(execTfeContainer(['ls'], {}, silentLogger), /does not exist/);
    });

    it('rejects when container is exited', async () => {
        stubContainerInspect(async () => containerState('exited'));
        await assert.rejects(execTfeContainer(['ls'], {}, silentLogger), /is stopped/);
    });

    it('executes command when container is running', async () => {
        stubContainerExec(
            async () => containerState('running'),
            async () => fakeExec({ stdout: 'test output' }),
        );
        const stdout = new TailBuffer();
        const result = await execTfeContainer(['test'], { sink: { stdout, stderr: new TailBuffer() } }, silentLogger);
        assert.equal(result, 0);
        assert.equal(stdout.text(), 'test output');
    });

    it('streams stdout and stderr', async () => {
        stubContainerExec(
            async () => containerState('running'),
            async () => fakeExec({ stdout: 'out', stderr: 'err' }),
        );
        const stdout = new TailBuffer();
        const stderr = new TailBuffer();
        const result = await execTfeContainer(['test'], { sink: { stdout, stderr } }, silentLogger);
        assert.equal(result, 0);
        assert.equal(stdout.text(), 'out');
        assert.equal(stderr.text(), 'err');
    });

    it('returns a non-zero exit code when command fails', async () => {
        stubContainerExec(
            async () => containerState('running'),
            async () => fakeExec({ exitCode: 1 }),
        );
        const result = await execTfeContainer(['test'], {}, silentLogger);
        assert.equal(result, 1);
    });

    it('aborts when command is interrupted', async () => {
        stubContainerExec(
            async () => containerState('running'),
            async () => fakeExec({ exitCode: 130 }),
        );
        const ac = new AbortController();
        ac.abort();
        await assert.rejects(execTfeContainer(['test'], { signal: ac.signal }, silentLogger), /Command aborted/);
    });
});
