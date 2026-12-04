/**
 * 트레이딩 페이지 타입 정의 (PRD-TRADING-001)
 */

// =====================================================
// 기본 열거형 타입
// =====================================================

export type Ticker = "SOXL" | "TQQQ";
export type Strategy = "Pro1" | "Pro2" | "Pro3";
export type OrderType = "BUY" | "SELL";
export type OrderMethod = "LOC" | "MOC";

// =====================================================
// 엔티티 인터페이스
// =====================================================

/**
 * 트레이딩 계좌
 */
export interface TradingAccount {
  id: string;
  userId: string;
  name: string;
  ticker: Ticker;
  // 시드 금액은 담지 않는다 - 날짜마다 다를 수 있어 시드 이력에서 그날의 시드를 읽는다 (ADR-0005)
  strategy: Strategy;
  // 운용 시작일(첫 사이클의 시작일). 사이클이 끝나도 바뀌지 않는다.
  cycleStartDate: string;
  cycleNumber: number;
  lastProcessedDate: string | null;
  lastViewedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * 시드 이력의 한 줄 - 적용일부터 쓰이는 시드 금액 (ADR-0005)
 */
export interface SeedHistoryEntry {
  effectiveDate: string;
  seedCapital: number;
}

/**
 * 화면에 보일 시드 상태 (ADR-0005, ADR-0007)
 * - current: 오늘의 시드. 오늘 바꿨으면 바꾼 시드다 - 바꾼 시드는 오늘 주문표부터 쓰인다
 * - previous: 직전 거래일의 시드. 모르면 current와 같다
 * - appliedToday: 오늘 새 시드가 처음 적용됐으면 직전 거래일의 시드와 오늘의 시드. 아니면 null
 */
export interface SeedStatus {
  current: number;
  previous: number;
  appliedToday: { previous: number; current: number } | null;
}

/**
 * 티어별 보유 현황
 */
export interface TierHolding {
  id: string;
  accountId: string;
  tier: number;
  buyPrice: number | null;
  shares: number;
  buyDate: string | null;
  sellTargetPrice: number | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * 당일 주문표
 */
export interface DailyOrder {
  id: string;
  accountId: string;
  date: string;
  tier: number;
  type: OrderType;
  orderMethod: OrderMethod;
  limitPrice: number;
  shares: number;
  executed: boolean;
  createdAt: string;
  updatedAt: string;
}

// =====================================================
// 생성/수정 DTO
// =====================================================

/**
 * 트레이딩 계좌 생성 요청
 */
export interface CreateTradingAccountRequest {
  name: string;
  ticker: Ticker;
  seedCapital: number;
  strategy: Strategy;
  cycleStartDate: string;
}

/**
 * 트레이딩 계좌 수정 요청
 * 종목은 계좌를 만들 때 정하고 바꿀 수 없으므로 담지 않는다 (#112).
 * 시드는 적용일이 붙은 이력으로 따로 바꾼다 (PUT /api/trading/accounts/[id]/seed, ADR-0005).
 */
export interface UpdateTradingAccountRequest {
  name?: string;
  strategy?: Strategy;
  // 운용 시작일(첫 사이클의 시작일). 첫 일일 마감 전에만 바꿀 수 있다.
  cycleStartDate?: string;
}

// =====================================================
// 응답 타입
// =====================================================

/**
 * 계좌 상세 (holdings 포함)
 */
export interface TradingAccountWithHoldings extends TradingAccount {
  holdings: TierHolding[];
  totalShares: number;
  isCycleInProgress: boolean;
}

/**
 * 계좌 목록 응답의 계좌 - 목록의 시드 열은 오늘의 시드(seed.current)다 (ADR-0005)
 * 목록은 사이클 진행 여부를 따로 붙이지 않는다.
 */
export interface TradingAccountListItem extends Omit<
  TradingAccountWithHoldings,
  "isCycleInProgress"
> {
  seed: SeedStatus;
}

/**
 * 계좌 상세 응답의 계좌 - 시드 상태를 붙인다 (ADR-0005)
 */
export interface TradingAccountDetail extends TradingAccountWithHoldings {
  seed: SeedStatus;
}

// =====================================================
// 수익 기록 타입 (SPEC-TRADING-002)
// =====================================================

/**
 * 매도 체결 시 수익 기록
 */
export interface ProfitRecord {
  id: string;
  accountId: string;
  cycleNumber: number;
  tier: number;
  ticker: Ticker;
  strategy: Strategy;
  buyDate: string;
  buyPrice: number;
  buyQuantity: number;
  sellDate: string;
  sellPrice: number;
  buyAmount: number;
  sellAmount: number;
  profit: number;
  profitRate: number;
  createdAt: string;
}

/**
 * 월별 수익 요약
 */
export interface MonthlyProfitSummary {
  yearMonth: string;
  records: ProfitRecord[];
  totalTrades: number;
  totalBuyAmount: number;
  totalSellAmount: number;
  totalProfit: number;
  averageProfitRate: number;
}

/**
 * 수익 현황 API 응답
 */
export interface ProfitStatusResponse {
  accountId: string;
  months: MonthlyProfitSummary[];
  grandTotal: {
    totalTrades: number;
    totalBuyAmount: number;
    totalSellAmount: number;
    totalProfit: number;
    averageProfitRate: number;
  };
}
