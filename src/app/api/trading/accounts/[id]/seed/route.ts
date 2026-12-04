/**
 * 시드 변경 API (ADR-0004, ADR-0006, ADR-0007, #116, #117)
 * PUT /api/trading/accounts/[id]/seed - 시드를 바꾼다. 새 시드는 오늘 주문표부터 쓰인다.
 */

import { NextResponse } from "next/server";
import {
  getAuthUserId,
  unauthorizedResponse,
  notFoundResponse,
  validationErrorResponse,
  serverErrorResponse,
  type RouteParams,
} from "@/lib/api-utils";
import { getTodayTradingDate } from "@/lib/date";
import { ChangeSeedCapitalSchema } from "@/lib/validations/trading";
import type { CycleEndingSeedChange } from "@/strategy";
import { changeSeed } from "@/trading";

/** 확인이 필요한 감액의 409 문구 */
const CONFIRMATION_MESSAGES: Record<CycleEndingSeedChange, string> = {
  ends: "이 감액은 오늘 주문표에서 보유 티어를 모두 팔아 사이클을 끝냅니다. 확인한 뒤 다시 보내 주세요",
};

/**
 * PUT /api/trading/accounts/[id]/seed
 * 본문 { seedCapital, confirmedClassification? }. 응답은 바꾼 뒤의 시드 상태 { seed }.
 *
 * 바꾼 날은 서버의 UTC 날짜이고, 바꾼 시드는 그날 주문표부터 쓰인다 (ADR-0007). 오늘 주문을
 * 이미 증권사에 냈다면 바뀐 주문표대로 고치는 것은 사용자의 일이다.
 *
 * 사이클 중에도 받는다 (ADR-0004). 사이클 중 감액은 서버가 감액 경계를 새로 계산해 분류한다.
 * 사이클을 끝내는 감액인데 사용자가 그것을 확인하지 않았으면(confirmedClassification) 409
 * { error, classification, seedCutLimits }로 거절한다 - 오래 열려 있던 화면이 사용자에게 지금의
 * 분류로 다시 묻게 하려는 것이다.
 *
 * 오늘 주문이 이미 체결 처리됐으면 422로 거절한다 - 체결은 오늘의 시드로 기록됐다.
 */
export async function PUT(request: Request, { params }: RouteParams): Promise<NextResponse> {
  const userId = await getAuthUserId();
  if (!userId) {
    return unauthorizedResponse();
  }

  try {
    const { id } = await params;
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    const parsed = ChangeSeedCapitalSchema.safeParse(body);
    if (!parsed.success) {
      return validationErrorResponse(parsed.error.flatten());
    }

    const outcome = await changeSeed(
      id,
      userId,
      parsed.data.seedCapital,
      getTodayTradingDate(),
      parsed.data.confirmedClassification ?? null
    );
    if (!outcome) {
      return notFoundResponse("Account");
    }

    if (outcome.status === "todayExecuted") {
      return NextResponse.json(
        {
          error:
            "오늘 주문이 이미 체결 처리되어 오늘은 시드를 바꿀 수 없습니다. 다음 거래일 주문표가 나온 뒤(한국 시각 09:00 이후) 바꿔 주세요",
        },
        { status: 422 }
      );
    }

    if (outcome.status === "needsConfirmation") {
      const { classification, seedCutLimits } = outcome;
      return NextResponse.json(
        { error: CONFIRMATION_MESSAGES[classification], classification, seedCutLimits },
        { status: 409 }
      );
    }

    return NextResponse.json({ seed: outcome.seed });
  } catch (error) {
    console.error("Failed to change seed capital:", error);
    return serverErrorResponse();
  }
}
