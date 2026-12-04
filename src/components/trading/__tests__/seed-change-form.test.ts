/**
 * 설정 카드의 시드 칸 편집 규칙 테스트 (#119, ADR-0004, ADR-0006, ADR-0007)
 *
 * - 시드 변경 분류는 감액 경계(계좌 상세 응답, 또는 409 응답의 경계)로 서버와 같은 함수가 정한다.
 * - 사이클을 끝내는 감액은 확인 체크를 해야 저장된다. 확인은 확인한 분류·새 시드·감액 경계에
 *   묶여, 그중 하나라도 바뀌면 풀린다.
 * - 바꾼 시드는 오늘 주문표부터 쓰이고, 도움말은 이미 낸 주문을 고치라고 알린다.
 */
import { describe, it, expect } from "vitest";
import type { SeedStatus } from "@/types/trading";
import { SEED_CHANGE_HINT, seedChangeForm, type SeedChangeFormInput } from "../seed-change-form";

/** 오늘의 시드 $10,000 */
const SEED: SeedStatus = { current: 10_000, previous: 10_000, appliedToday: null };
/** 직전 거래일의 시드 $10,000, 직전 마감 예수금 $5,000 */
const LIMITS = { previousSeed: 10_000, closedCash: 5_000 };

function form(overrides: Partial<SeedChangeFormInput>) {
  return seedChangeForm({
    seed: SEED,
    enteredSeed: SEED.current,
    seedCutLimits: LIMITS,
    recheck: null,
    confirmation: null,
    ...overrides,
  });
}

describe("seedChangeForm() - 안내와 저장", () => {
  it("시드를 그대로 두면 보낼 변경이 없고, 도움말은 오늘 주문표부터 쓰인다고 알린다", () => {
    expect(form({})).toMatchObject({
      request: null,
      notice: null,
      showsCutZoneBar: false,
      confirmationKind: null,
      canSave: true,
      hint: "새 시드는 오늘 주문표부터 쓰입니다. 오늘 주문을 이미 증권사에 냈다면 바뀐 주문표대로 주문을 고치세요.",
    });
  });

  it("사이클 사이에는 감액 경계가 없어 안내·막대·확인 없이 새 시드를 보낸다", () => {
    expect(form({ enteredSeed: 3_000, seedCutLimits: null })).toMatchObject({
      request: { seedCapital: 3_000 },
      notice: null,
      showsCutZoneBar: false,
      confirmationKind: null,
      canSave: true,
      hint: SEED_CHANGE_HINT,
    });
  });

  it("사이클 중 증액은 입금 안내만 하고 확인 없이 보낸다", () => {
    const result = form({ enteredSeed: 12_000 });

    expect(result.notice?.title).toBe("시드를 $2,000 늘립니다");
    expect(result).toMatchObject({
      showsCutZoneBar: false,
      confirmationKind: null,
      canSave: true,
      request: { seedCapital: 12_000 },
    });
  });

  it("사이클이 이어지는 감액은 감액 경계 막대를 보이고 확인 없이 보낸다", () => {
    expect(form({ enteredSeed: 8_000 })).toMatchObject({
      notice: { kind: "keep" },
      showsCutZoneBar: true,
      confirmationKind: null,
      canSave: true,
      request: { seedCapital: 8_000 },
    });
  });

  it("최소 시드보다 작게 입력하는 동안에는 안내와 막대를 보이지 않는다", () => {
    expect(form({ enteredSeed: 1_999 })).toMatchObject({
      notice: null,
      showsCutZoneBar: false,
      confirmationKind: null,
    });
  });

  it("오늘 이미 줄였으면 감액은 직전 거래일의 시드에서 재고, 시드 칸은 오늘의 시드로 비교한다", () => {
    // 오늘 $10,000에서 $8,000으로 줄여 둔 상태에서 $4,000으로 다시 줄인다 - 감액은 $6,000
    const changedToday: SeedStatus = {
      current: 8_000,
      previous: 10_000,
      appliedToday: { previous: 10_000, current: 8_000 },
    };

    expect(form({ seed: changedToday, enteredSeed: 8_000 }).request).toBeNull();
    expect(form({ seed: changedToday, enteredSeed: 4_000 })).toMatchObject({
      notice: { kind: "ends", title: "시드를 $4,000 줄입니다 - 사이클이 끝납니다" },
      showsCutZoneBar: true,
      confirmationKind: "ends",
    });
  });
});

describe("seedChangeForm() - 사이클을 끝내는 감액의 확인", () => {
  it("사이클을 끝내는 감액은 확인하기 전에는 저장할 수 없다", () => {
    expect(form({ enteredSeed: 3_000 })).toMatchObject({
      notice: { kind: "ends" },
      confirmationKind: "ends",
      canSave: false,
      request: { seedCapital: 3_000 },
    });
  });

  it("확인하면 저장할 수 있고, 확인한 분류를 함께 보낸다", () => {
    const unconfirmed = form({ enteredSeed: 3_000 });

    const confirmed = form({ enteredSeed: 3_000, confirmation: unconfirmed.confirmationTarget });

    expect(confirmed).toMatchObject({
      confirmed: true,
      canSave: true,
      request: { seedCapital: 3_000, confirmedClassification: "ends" },
    });
  });

  it("확인한 뒤 새 시드를 바꾸면 같은 분류여도 확인이 풀린다", () => {
    const confirmation = form({ enteredSeed: 3_000 }).confirmationTarget;

    expect(form({ enteredSeed: 4_000, confirmation })).toMatchObject({
      confirmationKind: "ends",
      confirmed: false,
      canSave: false,
    });
  });

  it("다시 읽은 감액 경계가 달라지면 분류가 같아도 확인이 풀린다", () => {
    const confirmation = form({ enteredSeed: 3_000 }).confirmationTarget;

    const reloaded = form({
      enteredSeed: 3_000,
      seedCutLimits: { previousSeed: 10_000, closedCash: 4_000 },
      confirmation,
    });

    expect(reloaded.request).toEqual({ seedCapital: 3_000 });
    expect(reloaded).toMatchObject({ confirmationKind: "ends", confirmed: false });
  });
});

describe("seedChangeForm() - 서버가 409로 다시 물었을 때", () => {
  // 화면을 연 뒤 일일 마감이 돌아 예수금이 줄어, 이어지는 감액이던 $6,000이 사이클을 끝내는 감액이 됐다
  const RECHECK = {
    seedCapital: 6_000,
    classification: "ends" as const,
    seedCutLimits: { previousSeed: 10_000, closedCash: 3_000 },
  };

  it("응답의 분류와 감액 경계로 다시 그리고 확인받는다", () => {
    expect(form({ enteredSeed: 6_000 }).confirmationKind).toBeNull();

    expect(form({ enteredSeed: 6_000, recheck: RECHECK })).toMatchObject({
      limits: RECHECK.seedCutLimits,
      notice: { kind: "ends" },
      confirmationKind: "ends",
      confirmed: false,
      canSave: false,
    });
  });

  it("다시 물은 뒤 새 시드를 고치면 응답의 감액 경계로 분류한다", () => {
    // 응답의 경계로는 감액 $2,000이 이어지는 감액이다
    expect(form({ enteredSeed: 8_000, recheck: RECHECK })).toMatchObject({
      limits: RECHECK.seedCutLimits,
      notice: { kind: "keep" },
      confirmationKind: null,
    });
  });
});
