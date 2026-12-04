/**
 * 시드 이력 규칙 테스트 (ADR-0005, ADR-0007, #116)
 *
 * 시드는 적용일이 붙은 이력으로 남는다. 이 파일은 DB 없이 이력을 읽고 바꾸는 규칙만 본다.
 * - 어느 날 D의 시드 = 적용일이 D 이하인 가장 최근 줄, 없으면 첫 줄
 * - 바꾼 시드의 적용일 = 바꾼 날(서버 UTC 날짜) - 그날 주문표부터 쓰인다(ADR-0007)
 * - 같은 날 다시 바꾸면 그날 줄을 덮어쓰고, 오늘 전의 시드로 되돌리면 그날 줄을 지운다.
 *
 * 날짜: 2026-11-10은 화요일, 2026-11-13은 금요일, 2026-11-16은 월요일이다.
 */
import { describe, it, expect } from "vitest";

import {
  changeSeedHistory,
  seedCapitalAndCutOn,
  seedCapitalOn,
  seedStatus,
} from "../trading/seed-capital";

/** 2026-11-02에 $10,000로 만든 계좌의 이력 */
const CREATED = [{ effectiveDate: "2026-11-02", seedCapital: 10_000 }];

describe("seedCapitalOn", () => {
  it("적용일이 그날 이하인 가장 최근 줄의 시드다", () => {
    const history = [
      { effectiveDate: "2026-11-02", seedCapital: 10_000 },
      { effectiveDate: "2026-11-05", seedCapital: 3_000 },
      { effectiveDate: "2026-11-09", seedCapital: 8_000 },
    ];

    expect(seedCapitalOn(history, "2026-11-04")).toBe(10_000);
    expect(seedCapitalOn(history, "2026-11-05")).toBe(3_000);
    expect(seedCapitalOn(history, "2026-11-06")).toBe(3_000);
    expect(seedCapitalOn(history, "2026-11-20")).toBe(8_000);
  });

  it("첫 변경 전의 모든 날짜에는 첫 시드가 쓰인다 - 계좌를 만든 날보다 앞선 운용 시작일에도", () => {
    const history = [
      { effectiveDate: "2026-11-05", seedCapital: 3_000 },
      { effectiveDate: "2026-11-02", seedCapital: 10_000 },
    ];

    expect(seedCapitalOn(history, "2026-10-01")).toBe(10_000);
  });

  it("이력이 없으면 던진다 - 계좌는 만들 때 첫 줄을 쓴다", () => {
    expect(() => seedCapitalOn([], "2026-11-10")).toThrow();
  });
});

describe("seedCapitalAndCutOn - 그날 줄어든 사이클 자본 (ADR-0006, #117)", () => {
  // 2026-11-13(금)에 $10,000 → $3,000로 줄여 적용일이 2026-11-16(월)이다
  const CUT = [...CREATED, { effectiveDate: "2026-11-16", seedCapital: 3_000 }];

  it("적용일에는 직전 거래일의 시드에서 그날 시드를 뺀 만큼 줄어든다", () => {
    expect(seedCapitalAndCutOn(CUT, "2026-11-16", "2026-11-13")).toEqual({
      seedCapital: 3_000,
      capitalCut: 7_000,
    });
  });

  it("적용일이 휴장일이면 그 뒤 첫 거래일에 줄어든다 - 직전 거래일이 적용일 전이다", () => {
    // 11-16이 휴장이면 11-17의 직전 거래일은 11-13이다
    expect(seedCapitalAndCutOn(CUT, "2026-11-17", "2026-11-13").capitalCut).toBe(7_000);
  });

  it("적용일 다음 거래일부터는 줄지 않는다", () => {
    expect(seedCapitalAndCutOn(CUT, "2026-11-17", "2026-11-16").capitalCut).toBe(0);
  });

  it("늘린 날은 줄지 않았으므로 0이다", () => {
    const raised = [...CREATED, { effectiveDate: "2026-11-16", seedCapital: 12_000 }];

    expect(seedCapitalAndCutOn(raised, "2026-11-16", "2026-11-13")).toEqual({
      seedCapital: 12_000,
      capitalCut: 0,
    });
  });

  it("직전 거래일을 모르면 줄지 않은 것으로 본다", () => {
    expect(seedCapitalAndCutOn(CUT, "2026-11-16", null).capitalCut).toBe(0);
  });
});

describe("changeSeedHistory", () => {
  it("오늘 바꾼 시드는 오늘 주문표부터 쓰인다", () => {
    const history = changeSeedHistory(CREATED, 3_000, "2026-11-10");

    expect(history).toEqual([...CREATED, { effectiveDate: "2026-11-10", seedCapital: 3_000 }]);
    expect(seedCapitalOn(history, "2026-11-09")).toBe(10_000);
    expect(seedCapitalOn(history, "2026-11-10")).toBe(3_000);
  });

  it("주말에 바꿔도 바꾼 날이 적용일이다 - 그다음 거래일 주문표가 처음 쓴다", () => {
    expect(changeSeedHistory(CREATED, 3_000, "2026-11-14")).toEqual([
      ...CREATED,
      { effectiveDate: "2026-11-14", seedCapital: 3_000 },
    ]);
  });

  it("같은 날 다시 바꾸면 그날 줄을 덮어쓴다", () => {
    const first = changeSeedHistory(CREATED, 3_000, "2026-11-10");

    expect(changeSeedHistory(first, 5_000, "2026-11-10")).toEqual([
      ...CREATED,
      { effectiveDate: "2026-11-10", seedCapital: 5_000 },
    ]);
  });

  it("같은 날 오늘 전의 시드로 되돌리면 그날 줄을 지운다", () => {
    const first = changeSeedHistory(CREATED, 3_000, "2026-11-10");

    expect(changeSeedHistory(first, 10_000, "2026-11-10")).toEqual(CREATED);
  });

  it("지금 시드를 다시 보내면 아무것도 바뀌지 않는다", () => {
    expect(changeSeedHistory(CREATED, 10_000, "2026-11-10")).toEqual(CREATED);
  });

  it("계좌를 만든 날 바꾸면 첫 시드를 전날 줄로 남긴다 - 운용 시작일부터의 지난 날짜는 첫 시드 그대로다", () => {
    const createdToday = [{ effectiveDate: "2026-11-10", seedCapital: 10_000 }];

    const changed = changeSeedHistory(createdToday, 3_000, "2026-11-10");

    expect(changed).toEqual([
      { effectiveDate: "2026-11-09", seedCapital: 10_000 },
      { effectiveDate: "2026-11-10", seedCapital: 3_000 },
    ]);
    // 운용 시작일(2026-11-02)은 만든 날보다 앞이다
    expect(seedCapitalOn(changed, "2026-11-02")).toBe(10_000);
    // 같은 날 되돌리면 첫 시드만 남는다
    expect(changeSeedHistory(changed, 10_000, "2026-11-10")).toEqual([
      { effectiveDate: "2026-11-09", seedCapital: 10_000 },
    ]);
    // 바꾸지 않으면 그대로다
    expect(changeSeedHistory(createdToday, 10_000, "2026-11-10")).toEqual(createdToday);
  });

  it("오늘 전의 줄은 고치지 않는다", () => {
    const applied = [...CREATED, { effectiveDate: "2026-11-05", seedCapital: 3_000 }];

    expect(changeSeedHistory(applied, 10_000, "2026-11-10")).toEqual([
      ...applied,
      { effectiveDate: "2026-11-10", seedCapital: 10_000 },
    ]);
  });

  it("이 규칙 전에 저장된 적용 전 줄은 오늘 바꾸면 지워진다", () => {
    const legacyPending = [...CREATED, { effectiveDate: "2026-11-11", seedCapital: 3_000 }];

    expect(changeSeedHistory(legacyPending, 5_000, "2026-11-10")).toEqual([
      ...CREATED,
      { effectiveDate: "2026-11-10", seedCapital: 5_000 },
    ]);
  });
});

describe("seedStatus", () => {
  it("오늘 바꾸면 오늘의 시드가 바로 바뀌고 오늘 처음 적용됐다고 보인다", () => {
    const history = changeSeedHistory(CREATED, 3_000, "2026-11-10");

    expect(seedStatus(history, "2026-11-10", "2026-11-09")).toEqual({
      current: 3_000,
      previous: 10_000,
      appliedToday: { previous: 10_000, current: 3_000 },
    });
    // 그다음 거래일에는 직전 거래일에도 새 시드였다
    expect(seedStatus(history, "2026-11-11", "2026-11-10").appliedToday).toBeNull();
  });

  it("바꾸지 않았으면 직전 거래일의 시드와 오늘의 시드가 같다", () => {
    expect(seedStatus(CREATED, "2026-11-10", "2026-11-09")).toEqual({
      current: 10_000,
      previous: 10_000,
      appliedToday: null,
    });
  });

  it("휴장일에 바꿨으면 그다음 거래일이 실제 첫 적용일이다", () => {
    // 토요일(2026-11-14)에 바꿨다. 월요일의 직전 거래일(가격 행 기준)은 금요일이다
    const history = changeSeedHistory(CREATED, 3_000, "2026-11-14");

    expect(seedStatus(history, "2026-11-16", "2026-11-13").appliedToday).toEqual({
      previous: 10_000,
      current: 3_000,
    });
  });

  it("직전 거래일을 모르면(가격 행이 없으면) 오늘 적용 여부를 보이지 않는다", () => {
    const history = changeSeedHistory(CREATED, 3_000, "2026-11-10");

    expect(seedStatus(history, "2026-11-10", null)).toEqual({
      current: 3_000,
      previous: 3_000,
      appliedToday: null,
    });
  });

  it("같은 시드로 바뀐 줄은 새로 적용됐다고 보지 않는다", () => {
    const history = [...CREATED, { effectiveDate: "2026-11-11", seedCapital: 10_000 }];

    expect(seedStatus(history, "2026-11-11", "2026-11-10").appliedToday).toBeNull();
  });
});
