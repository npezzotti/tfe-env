import { afterEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import chalk from 'chalk';
import { createLogger, createStderrLogger } from '../../src/util/logger.js';

afterEach(() => mock.restoreAll());

describe('createLogger', () => {
  it('routes info to console.log', () => {
    const log = mock.method(console, 'log', () => {});
    createLogger(false).info('hello');
    assert.equal(log.mock.callCount(), 1);
    assert.equal(log.mock.calls[0]?.arguments[0], chalk.bold('hello'));
  });

  it('routes warn to console.warn', () => {
    const warn = mock.method(console, 'warn', () => {});
    createLogger(false).warn('hello');
    assert.equal(warn.mock.callCount(), 1);
    assert.equal(warn.mock.calls[0]?.arguments[0], chalk.yellow('hello'));
  });

  it('routes error to console.error', () => {
    const error = mock.method(console, 'error', () => {});
    createLogger(false).error('hello');
    assert.equal(error.mock.callCount(), 1);
    assert.equal(error.mock.calls[0]?.arguments[0], chalk.red('hello'));
  });

  it('suppresses debug output when debug is disabled', () => {
    const log = mock.method(console, 'log', () => {});
    createLogger(false).debug('hello');
    assert.equal(log.mock.callCount(), 0);
  });

  it('logs a prefixed message to console.log when debug is enabled', () => {
    const log = mock.method(console, 'log', () => {});
    createLogger(true).debug('hello');
    assert.equal(log.mock.callCount(), 1);
    assert.equal(log.mock.calls[0]?.arguments[0], chalk.gray('[debug] hello'));
  });
});

describe('createStderrLogger', () => {
  // process.stderr.write is overloaded; the cast only satisfies TypeScript.
  function stubStderrWrite() {
    return mock.method(
      process.stderr,
      'write',
      (() => true) as unknown as typeof process.stderr.write,
    );
  }

  for (const method of ['info', 'warn', 'error', 'debug'] as const) {
    it(`writes ${method} messages to stderr with a trailing newline`, () => {
      const write = stubStderrWrite();
      createStderrLogger()[method]('hello');
      assert.equal(write.mock.callCount(), 1);
      assert.equal(write.mock.calls[0]?.arguments[0], 'hello\n');
    });
  }
});
