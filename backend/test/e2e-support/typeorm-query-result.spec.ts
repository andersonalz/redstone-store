import { normalizeTypeOrmRows } from './typeorm-query-result';

describe('normalizeTypeOrmRows', () => {
  it('keeps SELECT rows unchanged', () => {
    expect(normalizeTypeOrmRows([{ id: 1 }, { id: 2 }])).toEqual([
      { id: 1 },
      { id: 2 },
    ]);
  });

  it('unwraps PostgreSQL UPDATE RETURNING rows', () => {
    expect(normalizeTypeOrmRows([[{ id: 7 }], 1])).toEqual([{ id: 7 }]);
  });

  it('normalizes a zero-row mutation to an empty list', () => {
    expect(normalizeTypeOrmRows([[], 0])).toEqual([]);
  });
});
