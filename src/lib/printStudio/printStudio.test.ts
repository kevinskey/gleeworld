import { describe, expect, it } from 'vitest';
import {
  effectivePrinterStatus, formatDuration, formatSize, formatVolume, makeBridgeToken,
  sha256Hex, trimNumber, validateJobOptions,
} from './printStudio';

describe('printStudio helpers', () => {
  it('formats sizes in the design unit', () => {
    expect(formatSize([108.513, 80, 95], 'mm')).toBe('108.5 × 80 × 95 mm');
    expect(formatSize(null, 'mm')).toBeNull();
    expect(formatSize([1, 2], 'mm')).toBeNull();
  });

  it('shows mm volumes as cm³', () => {
    expect(formatVolume(113186.456, 'mm')).toBe('113.2 cm³');
    expect(formatVolume(2.576, 'm')).toBe('2.58 m³');
    expect(formatVolume(undefined, 'mm')).toBeNull();
  });

  it('trims numbers sensibly', () => {
    expect(trimNumber(95)).toBe('95');
    expect(trimNumber(9.5)).toBe('9.5');
    expect(trimNumber(0.004)).toBe('0');
    expect(trimNumber(123.456)).toBe('123.5');
    expect(trimNumber(1234.5)).toBe('1235');
  });

  it('formats durations', () => {
    expect(formatDuration(4323)).toBe('1 h 12 min');
    expect(formatDuration(3600)).toBe('1 h');
    expect(formatDuration(90)).toBe('2 min');
    expect(formatDuration(0)).toBeNull();
    expect(formatDuration(null)).toBeNull();
  });

  it('treats a stale heartbeat as offline', () => {
    const now = Date.parse('2026-12-14T12:00:00Z');
    expect(effectivePrinterStatus('idle', '2026-12-14T11:59:30Z', now)).toBe('idle');
    expect(effectivePrinterStatus('printing', '2026-12-14T11:58:00Z', now)).toBe('offline');
    expect(effectivePrinterStatus('idle', null, now)).toBe('offline');
  });

  it('validates job options', () => {
    expect(validateJobOptions({ infill_pct: 15, copies: 1 })).toBeNull();
    expect(validateJobOptions({ infill_pct: 101, copies: 1 })).toMatch(/Infill/);
    expect(validateJobOptions({ infill_pct: 15, copies: 0 })).toMatch(/Copies/);
    expect(validateJobOptions({ infill_pct: 15.5, copies: 1 })).toMatch(/Infill/);
  });

  it('makes a token whose hash matches what the bridge function computes', async () => {
    const { token, hash } = await makeBridgeToken();
    expect(token.startsWith('gwp_')).toBe(true);
    expect(token.length).toBeGreaterThan(40);
    expect(hash).toHaveLength(64);
    expect(await sha256Hex(token)).toBe(hash);
    // Known vector so a change in hashing is caught, not just self-consistent.
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});
