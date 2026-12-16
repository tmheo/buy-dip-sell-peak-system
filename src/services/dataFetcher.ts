import YahooFinance from "yahoo-finance2";
import Decimal from "decimal.js";

import type { DailyPrice } from "../types/index.js";

/**
 * 가격을 소수점 2자리로 정규화 (금융 데이터 정밀도 보장)
 * decimal.js를 사용하여 부동소수점 오차 제거
 */
export function normalizePrice(value: number): number {
  return new Decimal(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber();
}

const yahooFinance = new YahooFinance();

const MAX_RETRIES = 3;
const RETRY_DELAY_MS = 2000;

// 지원하는 티커 목록과 상장일
const TICKER_CONFIG = {
  SOXL: { startDate: "2010-03-11" },
  TQQQ: { startDate: "2010-02-09" },
} as const;

export type SupportedTicker = keyof typeof TICKER_CONFIG;

interface ChartQuote {
  date: Date;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number | null;
  adjclose: number | null;
  volume: number | null;
}

interface ChartMeta {
  regularMarketPrice?: number | null;
  regularMarketTime?: Date | string | number | null;
}

interface ChartResult {
  meta?: ChartMeta;
  quotes: ChartQuote[];
}

/**
 * 현재 시세 정보
 */
export interface CurrentQuote {
  price: number;
  change: number;
  changePercent: number;
}

/**
 * 날짜를 YYYY-MM-DD 형식 문자열로 변환
 */
function formatDate(date: Date): string {
  return date.toISOString().split("T")[0];
}

/**
 * 오늘 날짜를 YYYY-MM-DD 형식으로 반환
 */
function getToday(): string {
  return formatDate(new Date());
}

/**
 * 지연 함수
 */
function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Rate limit 에러인지 확인
 */
function isRateLimitError(error: unknown): boolean {
  if (error instanceof Error) {
    return error.message.includes("Too Many Requests") || error.message.includes("429");
  }
  return false;
}

/**
 * 재시도 로직이 포함된 차트 데이터 조회
 */
async function fetchChartWithRetry(
  symbol: string,
  period1: string,
  period2: string,
  retries: number = MAX_RETRIES
): Promise<ChartResult> {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const result = await yahooFinance.chart(symbol, {
        period1,
        period2,
        interval: "1d",
      });
      return result as ChartResult;
    } catch (error: unknown) {
      if (isRateLimitError(error) && attempt < retries) {
        const waitTime = RETRY_DELAY_MS * attempt;
        console.log(`Rate limit 발생. ${waitTime / 1000}초 후 재시도... (${attempt}/${retries})`);
        await delay(waitTime);
        continue;
      }

      throw error;
    }
  }

  throw new Error("최대 재시도 횟수 초과");
}

/**
 * 마지막 봉의 종가가 비어 있으면 meta의 정규장 종가로 채운다.
 *
 * Yahoo는 장 마감 직후 몇 시간 ~ 반나절 동안 마지막 거래일 봉을
 * open/high/low/volume만 채우고 close·adjclose를 null로 내려준다.
 * 이 봉을 그대로 버리면 그날 가격이 DB에 들어가지 않으므로, 같은 거래일의
 * meta.regularMarketPrice(정규장 종가)로 close·adjclose를 채운다.
 * 최신일 adjClose는 close와 같고, 이후 Yahoo가 값을 채우면 다음 동기화의
 * changedRows로 자연히 덮어써진다.
 *
 * period2를 UTC 오늘 0시로 잘라 페치하므로 포함된 봉은 모두 정규장이 끝난 날이다.
 */
export function fillLastQuoteFromMeta(
  quotes: ChartQuote[],
  meta: ChartMeta | undefined
): ChartQuote[] {
  if (quotes.length === 0 || !meta) {
    return quotes;
  }
  const last = quotes[quotes.length - 1];
  if (last.close !== null && last.adjclose !== null) {
    return quotes;
  }
  const price = meta.regularMarketPrice;
  if (price === null || price === undefined || meta.regularMarketTime == null) {
    return quotes;
  }
  const marketTime = new Date(
    typeof meta.regularMarketTime === "number"
      ? meta.regularMarketTime * 1000
      : meta.regularMarketTime
  );
  const barTime = new Date(last.date);
  // meta 종가가 바로 이 봉의 거래일(같은 UTC 날짜, 봉 시작 이후) 것일 때만 쓴다
  if (formatDate(marketTime) !== formatDate(barTime) || marketTime < barTime) {
    return quotes;
  }
  const close = last.close ?? price;
  return [...quotes.slice(0, -1), { ...last, close, adjclose: last.adjclose ?? close }];
}

/**
 * Yahoo Finance 원시 데이터를 DailyPrice 배열로 변환
 * close: 당일 종가 (원시 데이터)
 * adjClose: 수정종가 (주식분할, 배당 등 반영)
 * 가격 데이터는 소수점 2자리로 정규화하여 부동소수점 오차 제거
 */
export function convertQuotesToPrices(quotes: ChartQuote[]): DailyPrice[] {
  return quotes
    .filter(
      (q) =>
        q.adjclose !== null &&
        q.close !== null &&
        q.open !== null &&
        q.high !== null &&
        q.low !== null
    )
    .map((quote) => ({
      date: formatDate(new Date(quote.date)),
      open: normalizePrice(quote.open!),
      high: normalizePrice(quote.high!),
      low: normalizePrice(quote.low!),
      close: normalizePrice(quote.close!),
      adjClose: normalizePrice(quote.adjclose!),
      volume: quote.volume ?? 0,
    }));
}

/**
 * Yahoo Finance에서 티커의 전체 히스토리 다운로드
 */
export async function fetchAllHistory(ticker: SupportedTicker = "SOXL"): Promise<DailyPrice[]> {
  const config = TICKER_CONFIG[ticker];
  if (!config) {
    throw new Error(`지원하지 않는 티커입니다: ${ticker}`);
  }

  const today = getToday();
  console.log(`${ticker} 전체 히스토리 다운로드 중...`);
  console.log(`기간: ${config.startDate} ~ ${today}`);

  const result = await fetchChartWithRetry(ticker, config.startDate, today);

  if (!result.quotes || result.quotes.length === 0) {
    console.log("데이터가 없습니다.");
    return [];
  }

  const prices = convertQuotesToPrices(fillLastQuoteFromMeta(result.quotes, result.meta));
  console.log(`${prices.length}개의 데이터를 가져왔습니다.`);
  return prices;
}

/**
 * 현재 티커 시세 조회
 */
export async function fetchCurrentQuote(
  ticker: SupportedTicker = "SOXL"
): Promise<CurrentQuote | null> {
  if (!TICKER_CONFIG[ticker]) {
    throw new Error(`지원하지 않는 티커입니다: ${ticker}`);
  }

  try {
    const result = await yahooFinance.quote(ticker);
    const quote = Array.isArray(result) ? result[0] : result;
    return {
      price: normalizePrice(quote.regularMarketPrice ?? 0),
      change: normalizePrice(quote.regularMarketChange ?? 0),
      changePercent: normalizePrice(quote.regularMarketChangePercent ?? 0),
    };
  } catch (error) {
    console.error(`${ticker} 시세 조회 실패:`, error);
    return null;
  }
}

/**
 * 지원하는 모든 티커 목록 반환
 */
export function getSupportedTickers(): SupportedTicker[] {
  return Object.keys(TICKER_CONFIG) as SupportedTicker[];
}
