/**
 * 백테스트 실행 모듈
 * SPEC-PERF-001: REQ-F04, REQ-NF02
 */
import Decimal from "decimal.js";

import type { DailyPrice } from "@/types";
import { getAllPricesByTicker } from "@/database/prices";
import { buildDateToIndexMap } from "@/utils/date-index";
import type { SimilarityConfig } from "@/recommend/types";
import { MDD_WEIGHT } from "@/recommend/score";
import { clearRecommendationCache } from "@/recommend/service";
import { runRecommendBacktest } from "@/backtest-recommend";

import type { OptimizationConfig, BacktestMetrics } from "./types";

/** 가격 데이터 로드 결과 */
export interface PriceDataResult {
  prices: DailyPrice[];
  dateToIndexMap: Map<string, number>;
}

/** 데이터베이스에서 티커의 전체 가격 데이터 로드 */
export async function loadPriceData(ticker: "SOXL" | "TQQQ"): Promise<PriceDataResult> {
  const prices = await getAllPricesByTicker(ticker);
  return { prices, dateToIndexMap: buildDateToIndexMap(prices) };
}

/**
 * 전략 점수 계산
 * 공식: returnRate × exp(mdd(%) × MDD_WEIGHT), 수익률이 음수면 returnRate ÷ exp(mdd(%) × MDD_WEIGHT)
 * MDD가 클수록(큰 손실) 점수가 낮아짐
 *
 * MDD_WEIGHT는 % 단위 MDD에 맞춘 값이므로, 소수로 받은 mdd를 %로 바꿔 곱한다.
 * 수익률이 0 이상이면 추천 점수(recommend/score.ts)와 감점 비율이 같다.
 *
 * 수익률이 음수면 감점 계수로 나눈다. 곱하면 낙폭이 클수록 점수가 0에 가까워져
 * 수익률과 낙폭이 모두 나쁜 후보가 더 높은 점수를 받는다.
 *
 * @param returnRate - 수익률 (소수점, 예: 0.45 = 45%)
 * @param mdd - 최대 낙폭 (소수점, 예: -0.18 = -18%)
 */
export function calculateStrategyScore(returnRate: number, mdd: number): number {
  const mddFactor = new Decimal(mdd).mul(100).mul(MDD_WEIGHT).exp();
  const score =
    returnRate < 0
      ? new Decimal(returnRate).div(mddFactor)
      : new Decimal(returnRate).mul(mddFactor);

  return score.toDecimalPlaces(6, Decimal.ROUND_HALF_UP).toNumber();
}

/**
 * 커스텀 유사도 설정으로 백테스트 실행
 * similarityConfig가 null이면 기본 설정(베이스라인)으로 실행
 * 주의: priceData는 필수 파라미터입니다. loadPriceData()로 미리 로드하세요.
 */
export async function runBacktestWithParams(
  config: OptimizationConfig,
  similarityConfig: SimilarityConfig | null,
  priceData: PriceDataResult
): Promise<BacktestMetrics> {
  const { ticker, startDate, endDate, initialCapital } = config;
  const { prices, dateToIndexMap } = priceData;

  const startIndex = dateToIndexMap.get(startDate);
  if (startIndex === undefined) {
    throw new Error(`시작일 ${startDate}에 해당하는 가격 데이터가 없습니다.`);
  }

  const endIndex = dateToIndexMap.get(endDate);
  if (endIndex === undefined) {
    throw new Error(`종료일 ${endDate}에 해당하는 가격 데이터가 없습니다.`);
  }

  // 종료일까지의 가격 데이터만 사용
  const backtestPrices = prices.slice(0, endIndex + 1);

  clearRecommendationCache();

  const result = await runRecommendBacktest(
    { ticker, startDate, endDate, initialCapital },
    backtestPrices,
    startIndex,
    { similarityConfig: similarityConfig ?? undefined }
  );
  const strategyScore = calculateStrategyScore(result.returnRate, result.mdd);

  return {
    returnRate: result.returnRate,
    mdd: result.mdd,
    strategyScore,
    totalCycles: result.totalCycles,
    winRate: result.winRate,
  };
}
