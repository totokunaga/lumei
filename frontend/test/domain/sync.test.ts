import { wins } from '@/domain/sync';

import winsCases from '../../../backend/testdata/sync/wins.json';

// The API's Wins runs the same cases (backend/internal/application/contract_test.go),
// so the device and the API agree on which change wins.
describe('wins (BR-OFF-05)', () => {
  it.each(winsCases.cases)('$name', ({ incoming, stored, wins: expected }) => {
    expect(
      wins(
        { updatedAt: incoming.updated_at, deletedAt: incoming.deleted_at },
        { updatedAt: stored.updated_at, deletedAt: stored.deleted_at },
      ),
    ).toBe(expected);
  });
});
