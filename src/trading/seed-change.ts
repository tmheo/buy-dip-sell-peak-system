/**
 * 실계좌 시드 변경 조율 (ADR-0004, ADR-0006, ADR-0007, #117)
 *
 * 시드는 사이클 중에도 바꿀 수 있고, 바꾼 시드는 오늘 주문표부터 쓰인다. 직전 마감 예수금보다
 * 많이 줄이면 오늘 주문표가 보유 티어를 모두 팔아 사이클을 끝낸다(src/strategy의 endsCycleBySeedCut).
 * 이 모듈은 오늘의 사이클 상태로 감액 경계를 새로 계산해 그런 감액인지 가리고, 사용자가 확인한
 * 뒤에만 시드 이력에 쓴다. 경계와 분류의 규칙은 src/strategy가 소유한다.
 */

import {
  changeSeedCapital,
  getDailyOrders,
  getSeedStatus,
  getTradingAccountById,
  runInReadSnapshot,
  type DbExecutor,
} from "@/database/trading";
import type { CycleEndingSeedChange, CycleState, SeedCutLimits } from "@/strategy";
import {
  classifySeedChange,
  isCycleInProgress,
  mayEndCycle,
  needsSeedChangeConfirmation,
  seedCutLimits,
} from "@/strategy";
import type { SeedStatus, TradingAccount } from "@/types/trading";

import { loadCycleState } from "./orders";

/** 오늘의 사이클 상태와, 사이클 중이면 오늘 시드를 줄일 때의 감액 경계 (사이클 사이에는 null) */
export interface CycleStateWithSeedCutLimits {
  state: CycleState;
  seedCutLimits: SeedCutLimits | null;
}

/**
 * 오늘의 사이클 상태와 감액 경계를 같은 시점에서 읽는다.
 * 감액은 직전 거래일의 시드에서 잰다(seedCutLimits) - 오늘 먼저 바꾼 시드가 있어도 마찬가지다.
 *
 * @param account - 계좌
 * @param today - 오늘 (서버의 UTC 날짜, YYYY-MM-DD)
 * @param executor - 같은 시점에서 함께 읽을 실행자 (runInReadSnapshot 등)
 */
export async function loadCycleStateWithSeedCutLimits(
  account: TradingAccount,
  today: string,
  executor: DbExecutor
): Promise<CycleStateWithSeedCutLimits> {
  const [state, seed] = await Promise.all([
    loadCycleState(account, today, executor),
    getSeedStatus(account, today, executor),
  ]);
  if (!isCycleInProgress(state)) {
    return { state, seedCutLimits: null };
  }
  return { state, seedCutLimits: seedCutLimits(state, seed.previous) };
}

/**
 * 시드 변경 결과.
 * needsConfirmation은 사이클을 끝내는 감액인데 사용자가 그것을 확인하지 않아 쓰지 않았다는
 * 뜻이고, 서버가 새로 계산한 분류와 감액 경계를 담는다. todayExecuted는 오늘 주문이 이미 체결
 * 처리돼 쓰지 않았다는 뜻이다.
 */
export type SeedChangeOutcome =
  | { status: "changed"; seed: SeedStatus }
  | { status: "todayExecuted" }
  | {
      status: "needsConfirmation";
      classification: CycleEndingSeedChange;
      seedCutLimits: SeedCutLimits;
    };

/**
 * 시드를 바꾼다. 새 시드는 오늘 주문표부터 쓰인다 (ADR-0007).
 *
 * 사이클 중 감액은 오늘의 사이클 상태로 감액 경계를 새로 계산해 분류하고, 사이클을 끝내는 감액이면
 * 사용자가 그것을 확인했을 때만 쓴다(needsSeedChangeConfirmation) - 화면이 경계를 보인 뒤 일일
 * 마감이 돌아 경계가 바뀌었을 수 있어, 서버가 지금의 분류로 다시 묻게 한다. 사이클 사이에는 묻지 않는다.
 *
 * 오늘 주문이 이미 체결 처리됐으면(오늘 종가가 적재된 뒤 체결 API로 처리한 경우) 바꾸지 않는다.
 * 체결은 오늘의 시드로 기록됐고 체결된 주문표는 다시 만들지 않으므로, 오늘 시드를 바꾸면 이력과
 * 체결 기록이 어긋나고 감액 경계도 직전 마감이 아닌 오늘 체결 뒤의 예수금으로 계산된다.
 *
 * 분류와 쓰기는 한 트랜잭션이 아니다. 그 사이에 일일 마감이 끝나 보유가 바뀌어도 판정은
 * 그날 주문표가 그날의 상태로 다시 하므로 규칙이 어긋나지 않는다 - 이 분류는 사용자에게
 * 묻기 위한 것이다.
 *
 * @param seedCapital - 새 시드 (검증은 호출 경로가 마쳤다)
 * @param today - 바꾼 날 (서버의 UTC 날짜, YYYY-MM-DD)
 * @param confirmedClassification - 사용자가 확인한 분류 (사이클 끝). 확인하지 않았으면 null
 * @returns 결과. 계좌가 없거나 다른 사용자의 것이면 null
 */
export async function changeSeed(
  accountId: string,
  userId: string,
  seedCapital: number,
  today: string,
  confirmedClassification: CycleEndingSeedChange | null
): Promise<SeedChangeOutcome | null> {
  const judged = await runInReadSnapshot(async (snapshot) => {
    const account = await getTradingAccountById(accountId, userId, snapshot);
    if (!account) return null;
    const [loaded, todayOrders] = await Promise.all([
      loadCycleStateWithSeedCutLimits(account, today, snapshot),
      getDailyOrders(account.id, today, snapshot),
    ]);
    return { ...loaded, todayExecuted: todayOrders.some((order) => order.executed) };
  });
  if (!judged) {
    return null;
  }
  if (judged.todayExecuted) {
    return { status: "todayExecuted" };
  }

  const { seedCutLimits: limits } = judged;
  if (limits) {
    const classification = classifySeedChange(seedCapital, limits);
    if (
      mayEndCycle(classification) &&
      needsSeedChangeConfirmation(classification, confirmedClassification)
    ) {
      return { status: "needsConfirmation", classification, seedCutLimits: limits };
    }
  }

  const seed = await changeSeedCapital(accountId, userId, seedCapital, today);
  return seed && { status: "changed", seed };
}
