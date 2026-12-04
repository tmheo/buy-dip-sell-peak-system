/**
 * 시드를 바꿀 때 설정 카드가 보일 안내 (#119, ADR-0004, ADR-0006, ADR-0007)
 *
 * 입력은 입금·출금 금액이 아니라 새 시드다 - 사이클을 끝내는 감액은 출금액이 감액분과 다르다.
 * 입금·출금할 금액과 그 시점은 이 안내가 알려 준다.
 *
 * 시드 변경 분류와 감액 경계는 src/strategy의 classifySeedChange와 seedCutLimits가 정한다. 이 모듈은
 * 서버와 같은 classifySeedChange로 분류해 문장을 만들 뿐 규칙을 다시 계산하지 않는다 - 화면이 보인
 * 분류와 서버가 확인하는 분류가 어긋나지 않게 하려는 것이다. 분류를 따로 받지 않으므로 호출하는
 * 쪽이 새 시드와 맞지 않는 분류를 넘길 수 없다.
 *
 * 바꾼 시드는 오늘 주문표부터 쓰이고(ADR-0007), 이미 낸 주문을 고쳐야 한다는 것은 시드 칸의
 * 도움말이 알려 주므로 이 안내는 되풀이하지 않는다.
 */

import Decimal from "decimal.js";

import { MIN_SEED_CAPITAL } from "@/lib/validations/seed-capital-bounds";
import { classifySeedChange } from "@/strategy";
import type { SeedChangeKind, SeedCutLimits } from "@/strategy";

import { formatCurrency, formatSeedAmount } from "./format";

/** Bootstrap 색 이름 - 화면은 bg-, text-, alert- 뒤에 붙여 쓴다 */
export type SeedChangeColor = "info" | "success" | "danger";

const SEED_CHANGE_COLORS: Record<SeedChangeKind, SeedChangeColor> = {
  increase: "info",
  keep: "success",
  ends: "danger",
};

/** 시드 변경 분류의 색 - 감액 경계 막대의 칸과 안내가 같은 색을 쓴다 */
export function seedChangeColor(kind: SeedChangeKind): SeedChangeColor {
  return SEED_CHANGE_COLORS[kind];
}

export interface SeedChangeNotice {
  /** classifySeedChange로 본 시드 변경 분류 */
  kind: SeedChangeKind;
  title: string;
  lines: string[];
}

export interface SeedChangeInput {
  /** 오늘의 시드 - 입금·출금할 금액은 여기서 잰다 */
  currentSeed: number;
  /** 새 시드 */
  newSeed: number;
  /** 감액 경계 (계좌 상세 응답의 seedCutLimits, 또는 409 응답의 seedCutLimits) */
  limits: SeedCutLimits;
}

/**
 * 시드 변경의 안내
 *
 * 분류는 직전 거래일의 시드에서 잰 감액으로 정하고(classifySeedChange), 입금·출금할 금액은 오늘의
 * 시드에서 잰다. 둘은 같은 날 시드를 두 번 바꿀 때만 다르다.
 *
 * @returns 안내. 새 시드가 오늘의 시드와 같으면 null
 */
export function seedChangeNotice(input: SeedChangeInput): SeedChangeNotice | null {
  const { currentSeed, newSeed, limits } = input;
  const change = new Decimal(newSeed).sub(currentSeed);
  if (change.isZero()) return null;
  const kind = classifySeedChange(newSeed, limits);
  const diff = formatSeedAmount(change.abs().toNumber());
  if (kind === "ends") {
    const cut = formatSeedAmount(new Decimal(limits.previousSeed).sub(newSeed).toNumber());
    return {
      kind,
      title: `시드를 ${diff} ${change.gt(0) ? "늘립니다" : "줄입니다"} - 사이클이 끝납니다`,
      lines: [
        `직전 거래일의 시드에서 줄인 ${cut}가 직전 마감 예수금 ${formatCurrency(limits.closedCash)}보다 큽니다.`,
        `오늘 주문표가 매수 없이 보유 티어를 모두 MOC로 팔고 사이클이 끝납니다. 그다음 거래일부터 새 시드 ${formatSeedAmount(newSeed)}로 다음 사이클을 시작합니다.`,
        "출금할 금액은 매도 가격에 달려 있어 매도가 체결된 뒤 알려 드립니다.",
      ],
    };
  }
  return change.gt(0)
    ? {
        kind,
        title: `시드를 ${diff} 늘립니다`,
        lines: [`오늘 주문을 내기 전에 증권사 계좌에 ${diff}를 입금하세요.`],
      }
    : {
        kind,
        title: `시드를 ${diff} 줄입니다 - 사이클은 이어집니다`,
        lines: [`오늘 주문표부터 줄인 시드로 삽니다. ${diff}는 바로 출금해도 됩니다.`],
      };
}

/** 감액 경계 막대의 한 칸 - 한 시드 변경 분류. percent는 줄일 수 있는 금액 전체에서 차지하는 너비(%) */
export interface CutZone {
  kind: Exclude<SeedChangeKind, "increase">;
  percent: number;
  label: string;
}

export interface CutZoneBarLayout {
  zones: CutZone[];
  /** 입력한 감액의 위치(%) */
  markerPercent: number;
}

/**
 * 감액 경계 막대 - 줄일 수 있는 금액(직전 거래일의 시드 - 최소 시드)을 감액 경계로 나눠 이어감과
 * 사이클 끝의 칸을 두고 입력한 감액의 위치를 표시한다. 경계는 seedCutLimits의 값 그대로다.
 *
 * @param newSeed - 새 시드 (직전 거래일의 시드보다 작다)
 * @param limits - 감액 경계
 */
export function cutZoneBar(newSeed: number, limits: SeedCutLimits): CutZoneBarLayout {
  const maxCut = new Decimal(limits.previousSeed).sub(MIN_SEED_CAPITAL);
  const percentOf = (cut: Decimal.Value): Decimal =>
    Decimal.min(100, Decimal.max(0, new Decimal(cut).div(maxCut).mul(100)));
  const keepEnd = percentOf(limits.closedCash);
  // 너비가 없는 칸은 보이지 않는다 - 예수금이 0이면 이어감 칸이, 직전 마감 예수금이 줄일 수 있는
  // 금액보다 크면 사이클 끝 칸이 없다
  const zones = (
    [
      {
        kind: "keep",
        percent: keepEnd.toNumber(),
        label: `감액 ${formatCurrency(limits.closedCash)}까지 이어감`,
      },
      {
        kind: "ends",
        percent: new Decimal(100).sub(keepEnd).toNumber(),
        label: "그보다 크면 사이클 끝",
      },
    ] satisfies CutZone[]
  ).filter((zone) => zone.percent > 0);
  return {
    zones,
    markerPercent: percentOf(new Decimal(limits.previousSeed).sub(newSeed)).toNumber(),
  };
}

/** 사이클을 끝내는 감액(src/strategy의 mayEndCycle)을 저장하기 전에 확인받는 문장 */
export const CYCLE_END_CONFIRMATION =
  "오늘 주문표에서 보유 티어를 모두 팔고 사이클을 끝내는 것을 확인했습니다.";
