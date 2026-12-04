/**
 * 시드 감액의 경계와 분류 (ADR-0004, ADR-0006, ADR-0007, #117)
 *
 * 실계좌에서 오늘 바꾼 시드는 오늘 주문표부터 쓰인다(ADR-0007). 그날 주문표는 감액이 직전
 * 거래일까지 마감된 예수금보다 크면 보유 티어를 모두 판다(endsCycleBySeedCut). 그렇지 않으면
 * 오늘 매수가 새 시드의 예수금 안에서 계산되므로, 사이클이 끝날지는 바꾸는 순간에 정해진다.
 * 이 모듈은 그 경계와, 경계로 본 시드 변경의 분류를 낸다. 계좌 상세 화면과 시드 변경 API가
 * 같은 함수를 써서 화면이 보인 분류와 서버가 확인하는 분류가 어긋나지 않게 한다.
 */
import Decimal from "decimal.js";

import { availableCash } from "./calculations";
import type { CycleState, SeedChangeKind, SeedCutLimits } from "./types";

/**
 * 오늘 시드를 줄일 때의 감액 경계
 *
 * 감액은 직전 거래일의 시드에서 잰다 - 그날 주문표의 판정(capitalCut)이 직전 거래일의 시드와
 * 그날 시드의 차이이기 때문이다. 오늘 먼저 바꾼 시드가 있어도 마찬가지다.
 *
 * @param state - 오늘의 사이클 상태 (loadCycleState(account, 오늘)). 보유 티어와 실현손익만 쓴다
 * @param previousSeed - 직전 거래일의 시드
 */
export function seedCutLimits(state: CycleState, previousSeed: number): SeedCutLimits {
  const closedCash = availableCash({ ...state, cycleCapital: previousSeed, capitalCut: 0 });
  return { previousSeed, closedCash };
}

/**
 * 시드 변경의 분류
 *
 * - increase: 직전 거래일의 시드보다 늘린다
 * - ends: 감액이 직전 마감 예수금보다 커서 그날 주문표가 보유 티어를 모두 팔고 사이클을 끝낸다
 * - keep: 사이클이 이어진다 (바꾸지 않는 경우 포함)
 *
 * 감액이 경계와 같으면 예수금이 0으로 남고 사이클은 이어진다.
 *
 * @param newSeed - 새 시드
 * @param limits - seedCutLimits의 감액 경계
 */
export function classifySeedChange(newSeed: number, limits: SeedCutLimits): SeedChangeKind {
  const cut = new Decimal(limits.previousSeed).sub(newSeed);
  if (cut.lt(0)) return "increase";
  if (cut.gt(limits.closedCash)) return "ends";
  return "keep";
}

/** 사이클을 끝내 저장 전에 사용자의 확인을 받는 분류 */
export type CycleEndingSeedChange = Extract<SeedChangeKind, "ends">;

/**
 * 사이클을 끝내는 시드 변경인지 - 그렇다면 사용자가 확인한 뒤에만 저장한다.
 *
 * @param kind - classifySeedChange의 분류
 */
export function mayEndCycle(kind: SeedChangeKind): kind is CycleEndingSeedChange {
  return kind === "ends";
}

/**
 * 이 시드 변경을 저장하기 전에 확인받아야 하는지.
 * 화면이 분류를 보인 뒤 일일 마감이 돌아 경계가 바뀌었을 수 있으므로, 서버가 지금의 경계로
 * 사이클 끝이라고 보는데 사용자가 그것을 확인하지 않았으면 다시 묻는다.
 *
 * @param kind - 지금의 감액 경계로 본 분류 (classifySeedChange)
 * @param confirmed - 사용자가 확인한 분류. 확인하지 않았으면 null
 */
export function needsSeedChangeConfirmation(
  kind: SeedChangeKind,
  confirmed: CycleEndingSeedChange | null
): boolean {
  return mayEndCycle(kind) && confirmed !== kind;
}
