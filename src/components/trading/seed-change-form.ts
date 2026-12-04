/**
 * 설정 카드의 시드 칸 편집 규칙 (#119, ADR-0004, ADR-0006, ADR-0007)
 *
 * 입력한 새 시드와 계좌의 시드 상태, 감액 경계로 시드 칸이 보일 안내와 확인, 보낼 변경을 정한다.
 * 카드는 이 결과를 그리기만 한다.
 *
 * - 감액 경계는 계좌 상세 응답의 seedCutLimits다. 서버가 409로 다시 물었으면 그 응답의 경계와
 *   분류를 쓴다 - 화면을 연 뒤 일일 마감이 돌아 경계가 바뀐 경우다.
 * - 바꾼 시드는 오늘 주문표부터 쓰인다(ADR-0007). 오늘 주문을 이미 냈다면 고쳐야 한다는 것을
 *   도움말이 알린다.
 * - 사이클을 끝내는 감액은 확인 체크를 해야 저장된다. 확인은 확인한 분류·새 시드·감액 경계에
 *   묶여, 그중 하나라도 바뀌면 풀린다 - 저장에 실패해 다시 읽은 경계로 분류가 바뀌었는데 예전
 *   확인으로 보내는 일이 없게 한다.
 */

import { MIN_SEED_CAPITAL } from "@/lib/validations/seed-capital-bounds";
import { mayEndCycle } from "@/strategy";
import type { CycleEndingSeedChange, SeedCutLimits } from "@/strategy";
import type { SeedStatus } from "@/types/trading";

import { seedChangeToSend } from "./account-settings";
import { seedChangeNotice, type SeedChangeNotice } from "./seed-change-notices";

/** 시드 칸 아래 도움말 - 바꾼 시드가 언제부터 쓰이고, 이미 낸 주문은 어떻게 하는지 */
export const SEED_CHANGE_HINT =
  "새 시드는 오늘 주문표부터 쓰입니다. 오늘 주문을 이미 증권사에 냈다면 바뀐 주문표대로 주문을 고치세요.";

/** 시드 변경 API에 보낼 본문 (PUT /api/trading/accounts/[id]/seed) */
export interface SeedChangeRequest {
  seedCapital: number;
  /** 사용자가 확인한 시드 변경 분류. 확인하지 않았으면 없다 */
  confirmedClassification?: CycleEndingSeedChange;
}

/** 서버가 사이클을 끝내는 감액이라며 다시 물은 409 응답과, 그때 보낸 새 시드 */
export interface SeedChangeRecheck {
  seedCapital: number;
  classification: CycleEndingSeedChange;
  seedCutLimits: SeedCutLimits;
}

/** 사용자가 확인 체크를 한 대상 - 이 셋 중 하나라도 바뀌면 확인이 풀린다 */
export interface CycleEndConfirmation {
  classification: CycleEndingSeedChange;
  seedCapital: number;
  limits: SeedCutLimits;
}

export interface SeedChangeFormInput {
  /** 계좌의 시드 상태 (계좌 상세 응답의 account.seed) */
  seed: SeedStatus;
  /** 시드 칸에 입력한 새 시드 */
  enteredSeed: number;
  /** 계좌 상세 응답의 감액 경계. 사이클 사이에는 null */
  seedCutLimits: SeedCutLimits | null;
  /** 서버가 409로 다시 물었으면 그 응답. 편집을 시작하면 지운다 */
  recheck: SeedChangeRecheck | null;
  /** 사용자가 한 확인. 확인하지 않았으면 null */
  confirmation: CycleEndConfirmation | null;
}

export interface SeedChangeForm {
  /** 분류에 쓴 감액 경계. 사이클 사이에는 null */
  limits: SeedCutLimits | null;
  /** 입력한 새 시드의 안내. 사이클 사이이거나, 바꾸지 않거나, 최소 시드보다 작으면 null */
  notice: SeedChangeNotice | null;
  /** 감액 경계 막대를 보이는지 - 사이클 중 직전 거래일의 시드보다 줄일 때 */
  showsCutZoneBar: boolean;
  /** 시드 칸 아래 도움말 */
  hint: string;
  /** 확인받아야 하는 분류 - 확인 체크를 보인다. 확인할 것이 없으면 null */
  confirmationKind: CycleEndingSeedChange | null;
  /** 확인 체크를 하면 남길 확인. 확인할 것이 없으면 null */
  confirmationTarget: CycleEndConfirmation | null;
  /** 지금의 분류·새 시드·감액 경계를 확인했는지 */
  confirmed: boolean;
  /** 저장할 수 있는지 - 확인할 것이 있으면 확인해야 한다 */
  canSave: boolean;
  /** 보낼 시드 변경. 시드 칸이 오늘의 시드 그대로이면 null */
  request: SeedChangeRequest | null;
}

function sameLimits(a: SeedCutLimits, b: SeedCutLimits): boolean {
  return a.previousSeed === b.previousSeed && a.closedCash === b.closedCash;
}

function sameConfirmation(a: CycleEndConfirmation, b: CycleEndConfirmation): boolean {
  return (
    a.classification === b.classification &&
    a.seedCapital === b.seedCapital &&
    sameLimits(a.limits, b.limits)
  );
}

/**
 * 시드 칸의 안내·확인·보낼 변경
 */
export function seedChangeForm(input: SeedChangeFormInput): SeedChangeForm {
  const { seed, enteredSeed, recheck, confirmation } = input;
  const limits = recheck?.seedCutLimits ?? input.seedCutLimits;
  const seedToSend = seedChangeToSend(seed, enteredSeed);
  const valid = enteredSeed >= MIN_SEED_CAPITAL;

  const notice =
    limits && valid
      ? seedChangeNotice({ currentSeed: seed.current, newSeed: enteredSeed, limits })
      : null;
  // 서버가 다시 물은 새 시드 그대로이면 서버의 분류로 확인받는다
  const kind =
    recheck && recheck.seedCapital === enteredSeed ? recheck.classification : notice?.kind;
  const confirmationKind = seedToSend !== null && kind && mayEndCycle(kind) ? kind : null;
  const confirmationTarget =
    confirmationKind && limits
      ? { classification: confirmationKind, seedCapital: enteredSeed, limits }
      : null;
  const confirmed =
    confirmationTarget !== null &&
    confirmation !== null &&
    sameConfirmation(confirmationTarget, confirmation);

  return {
    limits,
    notice,
    showsCutZoneBar: limits !== null && valid && enteredSeed < limits.previousSeed,
    hint: SEED_CHANGE_HINT,
    confirmationKind,
    confirmationTarget,
    confirmed,
    canSave: confirmationKind === null || confirmed,
    request:
      seedToSend === null
        ? null
        : {
            seedCapital: seedToSend,
            ...(confirmed && confirmationKind ? { confirmedClassification: confirmationKind } : {}),
          },
  };
}
