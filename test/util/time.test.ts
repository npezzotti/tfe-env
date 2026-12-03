import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { parseDuration } from '../../src/util/time.js';

const now = 1_700_000_000_000;

describe('parseDuration', () => {
  it('subtracts a duration from the supplied time for either option', () => {
    assert.equal(parseDuration('since', '30s', now), now - 30_000);
    assert.equal(parseDuration('until', '10m', now), now - 600_000);
    assert.equal(parseDuration('since', '2h', now), now - 7_200_000);
    assert.equal(parseDuration('until', '1d', now), now - 86_400_000);
  });

  it('trims whitespace and accepts fractional durations', () => {
    assert.equal(parseDuration('until', ' \t1.5h\n', now), now - 5_400_000);
  });

  it('returns the supplied time for a zero duration with a unit', () => {
    assert.equal(parseDuration('since', '0s', now), now);
  });

  it('rejects unitless integers and decimals with a hint to add a unit', () => {
    assert.throws(() => parseDuration('since', '30', now), {
      message: 'since needs a unit, e.g. "30s", "10m" or "2h" (got "30").',
    });
    assert.throws(() => parseDuration('until', ' 1.5 ', now), {
      message: 'until needs a unit, e.g. "30s", "10m" or "2h" (got " 1.5 ").',
    });
  });

  it('rejects empty and whitespace-only input', () => {
    for (const raw of ['', ' \t ']) {
      assert.throws(() => parseDuration('since', raw, now), {
        message: `Invalid since value "${raw}". Use a duration like "30s", "10m", "2h" or "1d".`,
      });
    }
  });

  it('rejects malformed durations and unknown units', () => {
    for (const raw of ['soon', '10fortnights']) {
      assert.throws(() => parseDuration('until', raw, now), {
        message: `Invalid until value "${raw}". Use a duration like "30s", "10m", "2h" or "1d".`,
      });
    }
  });

  it('rejects negative durations', () => {
    assert.throws(() => parseDuration('until', '-30s', now), {
      message: 'until must be a positive duration (got "-30s").',
    });
  });
  
  it('accepts leading dot decimal notation', () => {
    assert.equal(parseDuration('since', '.5h', now), now - 1_800_000);
  });
});
