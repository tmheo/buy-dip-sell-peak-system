/**
 * 사이클 중 시드를 바꿀 때 설정 카드가 보일 안내 테스트 (#119, ADR-0004, ADR-0006, ADR-0007)
 *
 * - 입력은 새 시드다. 입금·출금할 금액과 그 시점은 안내 문구가 알려 준다.
 * - 시드 변경 분류(증액, 이어감, 사이클 끝)는 src/strategy의 classifySeedChange가 정한다 - 이
 *   안내는 그 함수로 분류해 문장을 만들 뿐 규칙을 다시 계산하지 않는다.
 * - 바꾼 시드는 오늘 주문표부터 쓰인다(ADR-0007). 이미 낸 주문을 고치라는 것은 시드 칸의
 *   도움말이 알려 주므로 이 안내는 되풀이하지 않는다.
 */
import { describe, it, expect } from "vitest";
import {
  CYCLE_END_CONFIRMATION,
  cutZoneBar,
  seedChangeColor,
  seedChangeNotice,
} from "../seed-change-notices";

/** 직전 거래일의 시드 $10,000, 직전 마감 예수금 $5,000 */
const LIMITS = { previousSeed: 10_000, closedCash: 5_000 };

describe("seedChangeNotice()", () => {
  it("증액이면 오늘 주문을 내기 전에 차액을 입금하라고 한다", () => {
    expect(seedChangeNotice({ currentSeed: 10_000, newSeed: 12_000, limits: LIMITS })).toEqual({
      kind: "increase",
      title: "시드를 $2,000 늘립니다",
      lines: ["오늘 주문을 내기 전에 증권사 계좌에 $2,000를 입금하세요."],
    });
  });

  it("예수금 이내의 감액이면 오늘 주문표부터 줄인 시드로 사고 바로 출금해도 된다고 한다", () => {
    expect(seedChangeNotice({ currentSeed: 10_000, newSeed: 8_000, limits: LIMITS })).toEqual({
      kind: "keep",
      title: "시드를 $2,000 줄입니다 - 사이클은 이어집니다",
      lines: ["오늘 주문표부터 줄인 시드로 삽니다. $2,000는 바로 출금해도 됩니다."],
    });
  });

  it("직전 마감 예수금과 같은 감액은 예수금이 0으로 남아 사이클이 이어진다", () => {
    expect(seedChangeNotice({ currentSeed: 10_000, newSeed: 5_000, limits: LIMITS })?.kind).toBe(
      "keep"
    );
  });

  it("사이클을 끝내는 감액이면 오늘 주문표가 모두 MOC로 팔고 그다음 거래일부터 새 시드로 다음 사이클을 시작하며, 출금할 금액은 매도가 체결된 뒤 알린다고 한다", () => {
    expect(seedChangeNotice({ currentSeed: 10_000, newSeed: 3_000, limits: LIMITS })).toEqual({
      kind: "ends",
      title: "시드를 $7,000 줄입니다 - 사이클이 끝납니다",
      lines: [
        "직전 거래일의 시드에서 줄인 $7,000가 직전 마감 예수금 $5,000.00보다 큽니다.",
        "오늘 주문표가 매수 없이 보유 티어를 모두 MOC로 팔고 사이클이 끝납니다. 그다음 거래일부터 새 시드 $3,000로 다음 사이클을 시작합니다.",
        "출금할 금액은 매도 가격에 달려 있어 매도가 체결된 뒤 알려 드립니다.",
      ],
    });
  });

  it("오늘 줄여 둔 시드를 다시 늘려도 직전 거래일의 시드 이하이면 이어감으로 분류하고, 입금할 금액은 오늘의 시드에서 잰다", () => {
    expect(seedChangeNotice({ currentSeed: 8_000, newSeed: 9_000, limits: LIMITS })).toEqual({
      kind: "keep",
      title: "시드를 $1,000 늘립니다",
      lines: ["오늘 주문을 내기 전에 증권사 계좌에 $1,000를 입금하세요."],
    });
  });

  it("오늘 사이클을 끝내게 줄여 둔 시드를 조금 늘려도 여전히 끝나면, 제목은 늘린다고 하고 감액은 직전 거래일의 시드에서 잰다", () => {
    const notice = seedChangeNotice({ currentSeed: 3_000, newSeed: 4_000, limits: LIMITS });

    expect(notice?.kind).toBe("ends");
    expect(notice?.title).toBe("시드를 $1,000 늘립니다 - 사이클이 끝납니다");
    expect(notice?.lines[0]).toBe(
      "직전 거래일의 시드에서 줄인 $6,000가 직전 마감 예수금 $5,000.00보다 큽니다."
    );
  });

  it("새 시드가 오늘의 시드와 같으면 입금도 출금도 없으니 안내하지 않는다", () => {
    expect(seedChangeNotice({ currentSeed: 10_000, newSeed: 10_000, limits: LIMITS })).toBeNull();
  });
});

describe("cutZoneBar()", () => {
  // 줄일 수 있는 금액은 직전 거래일의 시드 $10,000에서 최소 시드 $2,000까지 $8,000이다
  it("줄일 수 있는 금액 전체를 직전 마감 예수금으로 나눠 이어감과 사이클 끝의 칸을 두고, 입력한 감액의 위치를 표시한다", () => {
    expect(cutZoneBar(3_000, LIMITS)).toEqual({
      zones: [
        { kind: "keep", percent: 62.5, label: "감액 $5,000.00까지 이어감" },
        { kind: "ends", percent: 37.5, label: "그보다 크면 사이클 끝" },
      ],
      markerPercent: 87.5,
    });
  });

  it("직전 마감 예수금이 줄일 수 있는 금액보다 크면 사이클 끝 칸이 없다", () => {
    expect(cutZoneBar(2_000, { previousSeed: 10_000, closedCash: 9_000 })).toEqual({
      zones: [{ kind: "keep", percent: 100, label: "감액 $9,000.00까지 이어감" }],
      markerPercent: 100,
    });
  });

  it("예수금이 0이면 이어감 칸이 없다", () => {
    expect(cutZoneBar(8_000, { previousSeed: 10_000, closedCash: 0 })).toEqual({
      zones: [{ kind: "ends", percent: 100, label: "그보다 크면 사이클 끝" }],
      markerPercent: 25,
    });
  });
});

describe("CYCLE_END_CONFIRMATION", () => {
  it("사이클을 끝내는 감액은 오늘 주문표에서 모두 팔고 끝내는 것을 확인받는다", () => {
    expect(CYCLE_END_CONFIRMATION).toBe(
      "오늘 주문표에서 보유 티어를 모두 팔고 사이클을 끝내는 것을 확인했습니다."
    );
  });
});

describe("seedChangeColor()", () => {
  it("시드 변경 분류마다 막대 칸과 안내에 같은 Bootstrap 색을 쓴다", () => {
    expect(seedChangeColor("increase")).toBe("info");
    expect(seedChangeColor("keep")).toBe("success");
    expect(seedChangeColor("ends")).toBe("danger");
  });
});
