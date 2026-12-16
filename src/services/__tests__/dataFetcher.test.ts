/**
 * dataFetcher 변환 로직 테스트
 *
 * Yahoo는 장 마감 직후 마지막 거래일 봉의 close·adjclose를 null로 내려주고
 * 정규장 종가는 meta.regularMarketPrice에만 둔다. 이 봉을 버리지 않고
 * meta 종가로 채워 그날 가격이 저장되는지 검증한다.
 */
import { describe, it, expect } from "vitest";

import { convertQuotesToPrices, fillLastQuoteFromMeta } from "@/services/dataFetcher";

function quote(
  isoDate: string,
  overrides: Partial<{
    open: number | null;
    high: number | null;
    low: number | null;
    close: number | null;
    adjclose: number | null;
    volume: number | null;
  }> = {}
) {
  return {
    date: new Date(`${isoDate}T14:30:00Z`),
    open: 10,
    high: 11,
    low: 9,
    close: 10.5,
    adjclose: 10.4,
    volume: 1000,
    ...overrides,
  };
}

describe("fillLastQuoteFromMeta", () => {
  it("마지막 봉의 close·adjclose가 null이면 같은 거래일 meta 종가로 채운다", () => {
    const quotes = [
      quote("2026-12-14"),
      quote("2026-12-15", { open: 31.385, high: 33.13, low: 30.12, close: null, adjclose: null }),
    ];

    const filled = fillLastQuoteFromMeta(quotes, {
      regularMarketPrice: 30.14,
      regularMarketTime: new Date("2026-12-15T21:00:01Z"),
    });

    expect(filled[1]).toMatchObject({ close: 30.14, adjclose: 30.14, open: 31.385 });
    expect(filled[0]).toBe(quotes[0]);

    const prices = convertQuotesToPrices(filled);
    expect(prices.map((p) => p.date)).toEqual(["2026-12-14", "2026-12-15"]);
    expect(prices[1]).toMatchObject({ close: 30.14, adjClose: 30.14, open: 31.39 });
  });

  it("regularMarketTime이 초 단위 숫자여도 처리한다", () => {
    const quotes = [quote("2026-12-15", { close: null, adjclose: null })];

    const filled = fillLastQuoteFromMeta(quotes, {
      regularMarketPrice: 30.14,
      regularMarketTime: Date.parse("2026-12-15T21:00:01Z") / 1000,
    });

    expect(filled[0].close).toBe(30.14);
  });

  it("meta 종가가 다른 거래일 것이면 채우지 않는다", () => {
    const quotes = [quote("2026-12-15", { close: null, adjclose: null })];

    const filled = fillLastQuoteFromMeta(quotes, {
      regularMarketPrice: 30.14,
      regularMarketTime: new Date("2026-12-16T21:00:01Z"),
    });

    expect(filled[0].close).toBeNull();
    expect(convertQuotesToPrices(filled)).toEqual([]);
  });

  it("close만 있고 adjclose가 null이면 adjclose를 close로 채운다", () => {
    const quotes = [quote("2026-12-15", { close: 30.15, adjclose: null })];

    const filled = fillLastQuoteFromMeta(quotes, {
      regularMarketPrice: 30.14,
      regularMarketTime: new Date("2026-12-15T21:00:01Z"),
    });

    expect(filled[0]).toMatchObject({ close: 30.15, adjclose: 30.15 });
  });

  it("마지막 봉이 완전하거나 meta가 없으면 그대로 둔다", () => {
    const quotes = [quote("2026-12-15")];

    expect(
      fillLastQuoteFromMeta(quotes, {
        regularMarketPrice: 99,
        regularMarketTime: new Date("2026-12-15T21:00:01Z"),
      })
    ).toBe(quotes);
    expect(fillLastQuoteFromMeta(quotes, undefined)).toBe(quotes);
    expect(fillLastQuoteFromMeta([], undefined)).toEqual([]);
  });

  it("중간 봉의 null은 채우지 않는다", () => {
    const quotes = [quote("2026-12-14", { close: null, adjclose: null }), quote("2026-12-15")];

    const filled = fillLastQuoteFromMeta(quotes, {
      regularMarketPrice: 30.14,
      regularMarketTime: new Date("2026-12-15T21:00:01Z"),
    });

    expect(filled[0].close).toBeNull();
  });
});
