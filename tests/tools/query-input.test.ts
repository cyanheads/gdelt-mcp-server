/**
 * @fileoverview The shared non-blank `query` input: what it refuses and accepts, the pattern it
 * advertises, its cost on caller-sized values, and the query a call runs for the one it was given.
 * @module tests/tools/query-input.test
 */

import { z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import { describe, expect, it } from 'vitest';
import { queryInputSchema, resolveEffectiveQuery } from '@/mcp-server/tools/query-input.js';
import { expectLinearCost, fill, REGEX_SAFE_SIZES } from '../helpers/linear-cost.js';

const schema = queryInputSchema('Search query.');

describe('queryInputSchema', () => {
  it.each(['', ' ', '\t', ' \n ', '\r\n', ' ', '   '])('refuses the blank query %j', (query) => {
    const result = schema.safeParse(query);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe(
      'query must contain at least one non-whitespace character.',
    );
  });

  it.each(['a', ' bird flu ', '\t"x"\n', '-russia', '日本'])(
    'passes %j through unchanged',
    (query) => {
      expect(schema.parse(query)).toBe(query);
    },
  );

  it('advertises the rule as a JSON Schema pattern beside its description', () => {
    expect(z.toJSONSchema(schema)).toMatchObject({
      type: 'string',
      pattern: '\\S',
      description: 'Search query.',
    });
  });
});

/** Every blank shape scans to its end before failing; a non-blank one stops at its first character. */
describe('queryInputSchema — cost on caller-sized values', () => {
  it('stays linear in the query length', () => {
    expectLinearCost(
      [
        ['spaces with no other character', (n) => ' '.repeat(n), REGEX_SAFE_SIZES],
        ['one long line ending in a break', (n) => `${fill('§1 x', n - 2)}\ny`],
        ['breaks throughout', (n) => fill('  \r\n', n), REGEX_SAFE_SIZES],
        ['a long digit run', (n) => '1'.repeat(n)],
      ],
      (value) => {
        schema.safeParse(value);
      },
    );
  }, 0);
});

/** Which queries are grouped or refused is tabled in query-grammar.test.ts. */
describe('resolveEffectiveQuery', () => {
  it.each([
    'climate',
    ' bird flu ',
    '(flu OR pandemic)\tsourcecountry:US',
    '"life or death"',
    '“unclosed',
    'only a closer”',
    '«wrong pair”',
    '‘leading',
    '"sudan’s “blue nile”"',
    '"unclosed “phrase”',
    '“one "literal" two”',
    '6” pipe 8” pipe',
    'a» «b',
    "workers' rights",
    'prix or',
  ])('runs %j as given, surrounding whitespace included, with no notice', (query) => {
    expect(resolveEffectiveQuery(query)).toEqual({ query });
  });

  it.each([
    ['“life or death”', '"life or death"'],
    ['„climate change“', '"climate change"'],
    ['„blue nile”', '"blue nile"'],
    ['‟climate change”', '"climate change"'],
    ['«vie ou mort»', '"vie ou mort"'],
    ['»in Berlin«', '"in Berlin"'],
    // Swedish and Finnish open and close a quotation with the same mark.
    ['”grön energi” -»fossil gas»', '"grön energi" -"fossil gas"'],
    ['near5:”blue nile”', 'near5:"blue nile"'],
    ['“one” två ”tre”', '"one" två "tre"'],
    ['「生 OR 死」', '"生 OR 死"'],
    ['『水害』', '"水害"'],
    ['＂南極＂', '"南極"'],
    ['“one” «two» ORphan', '"one" "two" ORphan'],
    ['“one” “two', '"one" “two'],
    ['“one “two”', '“one "two"'],
    ['near5:“blue nile” -«bird flu»', 'near5:"blue nile" -"bird flu"'],
    ['sudan’s workers’ rights', "sudan's workers' rights"],
    ['l‘eau et l’été', "l'eau et l'été"],
    ['“Sudan’s army”', '"Sudan\'s army"'],
    ['"Sudan’s army" l’or', '"Sudan’s army" l\'or'],
    ['“one” or «two»', '("one" OR "two")'],
    ['(「a」 OR 「b」) OR 『c』', '("a" OR "b" OR "c")'],
  ])('normalizes %j before identifying OR operators', (input, expected) => {
    expect(resolveEffectiveQuery(input).query).toBe(expected);
    expect(resolveEffectiveQuery(expected).query).toBe(expected);
  });

  it('keeps an unpaired mark from turning a phrase into an OR group', () => {
    expect(() => resolveEffectiveQuery('“life or death')).toThrow(/no single reading/);
  });

  it('scans pasted quotes in linear time', () => {
    expectLinearCost(
      [
        ['openers without a closer', (n) => '“'.repeat(n)],
        ['a mark that opens and closes', (n) => fill('” »a', n)],
        ['pairs and apostrophes', (n) => fill('“l’or” ', n)],
        ['one line ending in a break', (n) => `${'«'.repeat(n - 2)}\na`],
        ['breaks throughout', (n) => fill('„\r\n', n)],
        ['unclosed phrase', (n) => `「${'1'.repeat(n - 1)}`],
      ],
      resolveEffectiveQuery,
    );
  }, 0);

  it('runs terms joined by OR as one group and says so, quoting the group as text', () => {
    expect(resolveEffectiveQuery('"SOL" or "BTC"')).toEqual({
      query: '("SOL" OR "BTC")',
      notice:
        'GDELT accepts OR, in any case, only inside parentheses, so this query ran as "(\\"SOL\\" OR \\"BTC\\")".',
    });
  });

  it('refuses an OR with no single reading as invalid_query, saying how to write it', () => {
    let thrown: unknown;
    try {
      resolveEffectiveQuery('climate OR energy sourcelang:english');
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(McpError);
    expect(thrown).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      data: {
        reason: 'invalid_query',
        recovery: { hint: expect.stringMatching(/^Wrap terms joined by OR in parentheses/) },
      },
    });
  });
});
