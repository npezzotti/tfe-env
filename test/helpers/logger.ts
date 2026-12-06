import type { Logger } from '../../src/util/logger.js';

export const silentLogger = { info() {}, debug() {}, warn() {}, error() {} } as unknown as Logger;
