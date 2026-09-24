import { describe, expect, it } from 'vitest';

import { ApiProblem, errorMessage } from './api.ts';

describe('errorMessage', () => {
  it('prefers the problem detail and appends field errors', () => {
    const problem = new ApiProblem({
      type: 'urn:agent-registry:problem:validation_failed',
      title: 'Validation failed',
      status: 422,
      code: 'validation_failed',
      detail: 'request validation failed',
      errors: [{ path: '/primary_domain', message: 'Invalid input' }],
    });

    expect(errorMessage(problem)).toBe('request validation failed — primary_domain: Invalid input');
    expect(problem.status).toBe(422);
  });

  it('falls back to the title and to plain errors', () => {
    expect(
      errorMessage(
        new ApiProblem({ type: 'x', title: 'Forbidden', status: 403, code: 'forbidden' }),
      ),
    ).toBe('Forbidden');
    expect(errorMessage(new Error('boom'))).toBe('boom');
    expect(errorMessage('weird')).toBe('Something went wrong');
  });
});
