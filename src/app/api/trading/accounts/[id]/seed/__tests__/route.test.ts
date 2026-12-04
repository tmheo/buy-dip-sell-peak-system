/**
 * PUT /api/trading/accounts/[id]/seed 테스트 (ADR-0004, ADR-0006, ADR-0007, #116, #117)
 *
 * 바꾼 시드는 바꾼 날(서버의 UTC 날짜)의 주문표부터 쓰인다. 응답은 바꾼 뒤의 시드 상태(seed)다.
 * 서버가 최소 $2,000, 최대 10억, 센트 단위를 검사한다.
 * 사이클 중에도 받는다. 사이클을 끝내는 감액(ends)은 본문의 confirmedClassification으로 확인하지
 * 않았으면 409로 거절하고, 그 분류와 감액 경계를 돌려준다 - 오래 열려 있던 화면이 사용자에게
 * 지금의 분류로 다시 묻게 하려는 것이다.
 *
 * 오늘은 2026-11-13(금)으로 정한다.
 * 사이클 중 감액은 직전 거래일을 가격 행으로 찾으므로, SOXL 상장(2010-03-11) 이전인
 * 2009-12-04(금)를 오늘로 하고 그 직전 거래일 2009-12-03(목)에 합성 종가 $100을 넣는다.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";
import { randomUUID } from "crypto";
import { eq, inArray } from "drizzle-orm";

vi.mock("@/auth", () => ({
  auth: vi.fn(),
}));

import { hasDb } from "@/test-utils/db";
import { mockLoggedIn, mockLoggedOut } from "@/lib/__tests__/auth-mock";
import { db } from "@/database/db-drizzle";
import { users } from "@/database/schema/auth";
import { dailyOrders, dailyPrices } from "@/database/schema/index";

const OWNER_ID = randomUUID();
const OTHER_USER_ID = randomUUID();
const TODAY = "2026-11-13";

describe.skipIf(!hasDb)("PUT /api/trading/accounts/[id]/seed", () => {
  let route: typeof import("../route");
  let trading: typeof import("@/database/trading");

  function put(id: string, body: unknown): Promise<Response> {
    return route.PUT(
      new Request(`http://localhost/api/trading/accounts/${id}/seed`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: typeof body === "string" ? body : JSON.stringify(body),
      }),
      { params: Promise.resolve({ id }) }
    );
  }

  async function createAccount(): Promise<string> {
    const account = await trading.createTradingAccount(
      OWNER_ID,
      {
        name: "시드 변경 테스트 계좌",
        ticker: "SOXL",
        seedCapital: 10_000,
        strategy: "Pro1",
        cycleStartDate: "2026-11-02",
      },
      "2026-11-02"
    );
    return account.id;
  }

  async function seedOn(id: string, date: string): Promise<number> {
    return (await trading.getSeedCapitalAndCutOn({ id, ticker: "SOXL" }, date)).seedCapital;
  }

  beforeAll(async () => {
    await db
      .insert(users)
      .values([
        { id: OWNER_ID, email: `test-${OWNER_ID}@test.com` },
        { id: OTHER_USER_ID, email: `test-${OTHER_USER_ID}@test.com` },
      ])
      .onConflictDoNothing();
    trading = await import("@/database/trading");
    route = await import("../route");
  });

  afterAll(async () => {
    // 계좌·티어 보유·시드 이력 CASCADE 삭제
    await db.delete(users).where(eq(users.id, OWNER_ID));
    await db.delete(users).where(eq(users.id, OTHER_USER_ID));
  });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(`${TODAY}T12:00:00Z`));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("바꾼 시드를 오늘 주문표부터 쓰도록 남기고 바꾼 뒤의 시드 상태를 돌려줘야 한다", async () => {
    mockLoggedIn(OWNER_ID);
    const id = await createAccount();

    const response = await put(id, { seedCapital: 3_000 });

    expect(response.status).toBe(200);
    // 직전 거래일(previous, appliedToday)은 가격 행으로 찾으므로 여기서는 오늘의 시드만 본다
    expect((await response.json()).seed.current).toBe(3_000);
    expect(await seedOn(id, "2026-11-12")).toBe(10_000);
    expect(await seedOn(id, TODAY)).toBe(3_000);
  });

  it("같은 날 원래 시드를 보내면 오늘 바꾼 것을 되돌려야 한다", async () => {
    mockLoggedIn(OWNER_ID);
    const id = await createAccount();
    await put(id, { seedCapital: 3_000 });

    const response = await put(id, { seedCapital: 10_000 });

    expect(response.status).toBe(200);
    expect((await response.json()).seed.current).toBe(10_000);
    expect(await seedOn(id, TODAY)).toBe(10_000);
  });

  it.each([
    [
      "최소 금액보다 작은 시드",
      { seedCapital: 1_999 },
      "시드 금액은 최소 $2,000 이상이어야 합니다",
    ],
    ["10억보다 큰 시드", { seedCapital: 1_000_000_001 }, "시드 금액은 10억 이하여야 합니다"],
    // 반올림해 받으면 지금 시드와 같은 값이 시드 변경으로 남는다
    [
      "센트보다 작은 단위가 있는 시드",
      { seedCapital: 10_000.001 },
      "시드 금액은 센트(소수 둘째 자리)까지만 입력할 수 있습니다",
    ],
  ])("%s는 400을 돌려주고 시드를 바꾸지 않아야 한다", async (_label, body, message) => {
    mockLoggedIn(OWNER_ID);
    const id = await createAccount();

    const response = await put(id, body);

    expect(response.status).toBe(400);
    const json = await response.json();
    expect(json.details.fieldErrors.seedCapital).toEqual([message]);
    expect(await seedOn(id, TODAY)).toBe(10_000);
  });

  it("최소 금액 $2,000 그대로는 받아야 한다", async () => {
    mockLoggedIn(OWNER_ID);
    const id = await createAccount();

    const response = await put(id, { seedCapital: 2_000 });

    expect(response.status).toBe(200);
  });

  it("숫자가 아닌 시드나 JSON이 아닌 본문은 400을 돌려줘야 한다", async () => {
    mockLoggedIn(OWNER_ID);
    const id = await createAccount();

    expect((await put(id, { seedCapital: "3000" })).status).toBe(400);
    expect((await put(id, "not json")).status).toBe(400);
  });

  it("확인한 분류가 사이클을 끝낼 수 있는 분류가 아니면 400을 돌려줘야 한다", async () => {
    mockLoggedIn(OWNER_ID);
    const id = await createAccount();

    for (const confirmedClassification of ["keep", "depends"]) {
      expect((await put(id, { seedCapital: 3_000, confirmedClassification })).status).toBe(400);
    }
  });

  it("다른 사용자의 계좌는 404를 돌려주고 시드를 바꾸지 않아야 한다", async () => {
    const id = await createAccount();
    mockLoggedIn(OTHER_USER_ID);

    const response = await put(id, { seedCapital: 3_000 });

    expect(response.status).toBe(404);
    expect(await seedOn(id, TODAY)).toBe(10_000);
  });

  it("로그인하지 않은 요청은 401을 돌려줘야 한다", async () => {
    const id = await createAccount();
    mockLoggedOut();

    const response = await put(id, { seedCapital: 3_000 });

    expect(response.status).toBe(401);
  });
});

/**
 * 사이클 중 감액의 확인 흐름 (ADR-0006, ADR-0007, #117)
 *
 * 계좌: Pro1, 시드 $20,000, 티어 1을 $100 × 100주 = $10,000 보유.
 * - 직전 마감 예수금 = 20,000 - 10,000 = $10,000
 * 바꾼 시드는 오늘 주문표부터 쓰이므로 오늘 매수도 새 시드의 예수금 안에서 나온다. 그래서
 * 감액 $10,000까지는 사이클이 이어지고(keep), 그보다 크면 오늘 주문표가 모두 판다(ends).
 */
describe.skipIf(!hasDb)("PUT /api/trading/accounts/[id]/seed - 사이클 중 감액", () => {
  const CYCLE_OWNER_ID = randomUUID();
  const CYCLE_TODAY = "2009-12-04";
  const LIMITS = { previousSeed: 20_000, closedCash: 10_000 };
  let route: typeof import("../route");
  let trading: typeof import("@/database/trading");
  const syntheticPriceIds: number[] = [];

  function put(id: string, body: unknown): Promise<Response> {
    return route.PUT(
      new Request(`http://localhost/api/trading/accounts/${id}/seed`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
      { params: Promise.resolve({ id }) }
    );
  }

  async function createAccountInCycle(): Promise<string> {
    const account = await trading.createTradingAccount(
      CYCLE_OWNER_ID,
      {
        name: "사이클 중 시드 변경 테스트 계좌",
        ticker: "SOXL",
        seedCapital: 20_000,
        strategy: "Pro1",
        cycleStartDate: "2009-12-01",
      },
      "2009-12-01"
    );
    await trading.updateTierHolding(account.id, 1, {
      buyPrice: 100,
      shares: 100,
      buyDate: "2009-12-02",
    });
    return account.id;
  }

  /** 오늘 주문표에 쓰일 시드 */
  async function todaySeed(id: string): Promise<number> {
    return (await trading.getSeedCapitalAndCutOn({ id, ticker: "SOXL" }, CYCLE_TODAY)).seedCapital;
  }

  beforeAll(async () => {
    await db
      .insert(users)
      .values({ id: CYCLE_OWNER_ID, email: `test-${CYCLE_OWNER_ID}@test.com` })
      .onConflictDoNothing();
    const inserted = await db
      .insert(dailyPrices)
      .values({
        ticker: "SOXL",
        date: "2009-12-03",
        open: 100,
        high: 100,
        low: 100,
        close: 100,
        adjClose: 100,
        volume: 1000,
      })
      .onConflictDoNothing()
      .returning({ id: dailyPrices.id });
    syntheticPriceIds.push(...inserted.map((row) => row.id));
    trading = await import("@/database/trading");
    route = await import("../route");
  });

  afterAll(async () => {
    await db.delete(users).where(eq(users.id, CYCLE_OWNER_ID));
    if (syntheticPriceIds.length > 0) {
      await db.delete(dailyPrices).where(inArray(dailyPrices.id, syntheticPriceIds));
    }
  });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(`${CYCLE_TODAY}T12:00:00Z`));
    mockLoggedIn(CYCLE_OWNER_ID);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ["증액", 25_000],
    ["직전 마감 예수금 이내의 감액", 15_000],
    ["직전 마감 예수금과 같은 감액", 10_000],
  ])("%s은 확인 없이 받아 오늘 주문표부터 써야 한다", async (_label, seedCapital) => {
    const id = await createAccountInCycle();

    const response = await put(id, { seedCapital });

    expect(response.status).toBe(200);
    expect((await response.json()).seed).toEqual({
      current: seedCapital,
      previous: 20_000,
      appliedToday: { previous: 20_000, current: seedCapital },
    });
    expect(await todaySeed(id)).toBe(seedCapital);
  });

  it("직전 마감 예수금보다 큰 감액은 확인이 없으면 409로 분류와 감액 경계를 돌려주고 시드를 바꾸지 않아야 한다", async () => {
    const id = await createAccountInCycle();

    const response = await put(id, { seedCapital: 9_999.99 });

    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body).toMatchObject({ classification: "ends", seedCutLimits: LIMITS });
    expect(body).not.toHaveProperty("effectiveDate");
    expect(typeof body.error).toBe("string");
    expect(await todaySeed(id)).toBe(20_000);
  });

  it("사이클을 끝내는 감액으로 확인하고 다시 보내면 받아야 한다", async () => {
    const id = await createAccountInCycle();
    expect((await put(id, { seedCapital: 2_000 })).status).toBe(409);

    const response = await put(id, { seedCapital: 2_000, confirmedClassification: "ends" });

    expect(response.status).toBe(200);
    expect((await response.json()).seed).toEqual({
      current: 2_000,
      previous: 20_000,
      appliedToday: { previous: 20_000, current: 2_000 },
    });
    expect(await todaySeed(id)).toBe(2_000);
  });

  it("사이클을 끝내는 감액으로 확인했는데 지금은 이어지는 감액이면 그대로 받아야 한다", async () => {
    const id = await createAccountInCycle();

    const response = await put(id, { seedCapital: 15_000, confirmedClassification: "ends" });

    expect(response.status).toBe(200);
    expect(await todaySeed(id)).toBe(15_000);
  });

  it("오늘 먼저 줄였어도 감액은 직전 거래일의 시드에서 재서 분류해야 한다", async () => {
    // 오늘 $15,000으로 줄인 뒤 $9,000으로 다시 줄이면 감액은 $11,000 > 예수금 $10,000이다
    const id = await createAccountInCycle();
    expect((await put(id, { seedCapital: 15_000 })).status).toBe(200);

    const response = await put(id, { seedCapital: 9_000 });

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ classification: "ends", seedCutLimits: LIMITS });
    expect(await todaySeed(id)).toBe(15_000);
  });

  it("주말에 바꾸면 직전 거래일(금요일 전의 마지막 가격 행)의 예수금으로 분류해야 한다", async () => {
    // 2009-12-05(토)의 직전 거래일(가격 행 기준)은 2009-12-03(목)이다
    vi.setSystemTime(new Date("2009-12-05T12:00:00Z"));
    const id = await createAccountInCycle();

    const ended = await put(id, { seedCapital: 9_999.99 });
    expect(ended.status).toBe(409);
    expect(await ended.json()).toMatchObject({ classification: "ends", seedCutLimits: LIMITS });

    const kept = await put(id, { seedCapital: 10_000 });
    expect(kept.status).toBe(200);
  });

  it("오늘 주문이 이미 체결 처리됐으면 422를 돌려주고 시드를 바꾸지 않아야 한다", async () => {
    // 오늘 종가가 적재된 뒤 체결 API로 오늘 주문을 처리한 경우다. 체결은 오늘의 시드로 기록됐다
    const id = await createAccountInCycle();
    await db.insert(dailyOrders).values({
      accountId: id,
      date: CYCLE_TODAY,
      tier: 2,
      type: "BUY",
      orderMethod: "LOC",
      limitPrice: 99.99,
      shares: 20,
      executed: true,
      executedPrice: 99,
    });

    const response = await put(id, { seedCapital: 15_000 });

    expect(response.status).toBe(422);
    expect(typeof (await response.json()).error).toBe("string");
    expect(await todaySeed(id)).toBe(20_000);
  });

  it("다른 사용자의 계좌는 분류하기 전에 404를 돌려줘야 한다", async () => {
    const id = await createAccountInCycle();
    mockLoggedIn(randomUUID());

    const response = await put(id, { seedCapital: 2_000 });

    expect(response.status).toBe(404);
  });
});
