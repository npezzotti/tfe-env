import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';

import { expiresSoon } from '../../src/util/helpers.js';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
// Mid-June avoids DST transitions in the 3-day window for any time zone.
const now = Date.UTC(2026, 5, 15, 12, 0, 0);

describe('expiresSoon', () => {
  beforeEach(() => {
    mock.timers.enable({ apis: ['Date'], now });
  });

  afterEach(() => {
    mock.timers.reset();
  });

  it('returns true for a date that has already passed', () => {
    assert.equal(expiresSoon(new Date(now - DAY)), true);
  });

  it('returns true for the current time', () => {
    assert.equal(expiresSoon(new Date(now)), true);
  });

  it('returns true for a date within the next 3 days', () => {
    assert.equal(expiresSoon(new Date(now + HOUR)), true);
    assert.equal(expiresSoon(new Date(now + 2 * DAY)), true);
    assert.equal(expiresSoon(new Date(now + 3 * DAY - 1)), true);
  });

  it('returns false for a date exactly 3 days away', () => {
    assert.equal(expiresSoon(new Date(now + 3 * DAY)), false);
  });

  it('returns false for a date more than 3 days away', () => {
    assert.equal(expiresSoon(new Date(now + 3 * DAY + 1)), false);
    assert.equal(expiresSoon(new Date(now + 30 * DAY)), false);
  });

  it('crosses month boundaries correctly', () => {
    mock.timers.setTime(Date.UTC(2026, 5, 29, 12, 0, 0));
    const july1 = Date.UTC(2026, 6, 1, 12, 0, 0);
    const july3 = Date.UTC(2026, 6, 3, 12, 0, 0);
    assert.equal(expiresSoon(new Date(july1)), true);
    assert.equal(expiresSoon(new Date(july3)), false);
  });
});
