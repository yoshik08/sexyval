import { describe, expect, it } from 'vitest';
import { queueName } from '../shared/queues';

describe('queueName', () => {
  it('names known queues and makes unknown ids readable', () => {
    expect(queueName('competitive')).toBe('Competitive');
    expect(queueName('skirmish2v2')).toBe('Skirmish 2v2');
    expect(queueName('Skirmish2v2')).toBe('Skirmish 2v2');
    expect(queueName('')).toBe('Custom');
    expect(queueName(undefined)).toBe('Custom');
  });
});
