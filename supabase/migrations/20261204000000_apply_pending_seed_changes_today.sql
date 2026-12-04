-- 적용 전 시드 변경을 적용한 날로 옮긴다 (ADR-0007)
--
-- ADR-0005에서는 바꾼 시드가 다음 거래일 주문표부터 쓰여, 적용일이 오늘 뒤인 줄(적용 전 변경)이
-- 있을 수 있었다. ADR-0007부터는 바꾼 시드가 바꾼 날 주문표부터 쓰이므로 적용 전 변경이 없고,
-- 화면도 더는 보이지 않는다. 남아 있는 적용 전 변경은 "지금 바꿨다"로 보고 적용일을 이 마이그레이션을
-- 적용한 날(UTC 날짜, 서버의 시스템 날짜)로 옮긴다. 그날에 이미 줄이 있으면 새 규칙에서 같은 날
-- 다시 바꾼 것과 같으므로 그 줄을 지우고 덮어쓴다. 오늘 전의 날짜에 쓰이는 시드는 지난 주문표와
-- 체결에 쓰였으므로 바꾸지 않는다.
--
-- 옛 코드는 계좌마다 적용 전 줄을 많아야 하나 두었다. 둘 이상이면 어느 것이 사용자의 뜻인지 알 수
-- 없으므로 실패시킨다.
--
-- 새 코드는 적용 전 줄을 쓰지 않으므로 다시 적용해도 바뀌는 것이 없다(CI는 빈 DB에 다시 적용한다).
-- 한 트랜잭션으로 적용한다(psql -1).

DO $$
DECLARE
  problem text;
BEGIN
  SELECT format('account %s has %s pending seed changes', account_id, count(*))
    INTO problem
    FROM public.seed_capital_history
    WHERE effective_date > (now() AT TIME ZONE 'UTC')::date
    GROUP BY account_id
    HAVING count(*) > 1
    ORDER BY account_id
    LIMIT 1;
  IF problem IS NOT NULL THEN
    RAISE EXCEPTION 'apply pending seed changes migration failed: %', problem;
  END IF;
END
$$;

-- 오늘 전의 줄이 없는 계좌(오늘 만든 계좌)는 오늘 줄의 시드가 운용 시작일부터의 지난 날짜에
-- 쓰이고 있다. 오늘 줄을 지우기 전에 그 시드를 전날 줄로 남긴다(changeSeedHistory와 같은 규칙).
INSERT INTO public.seed_capital_history (account_id, effective_date, seed_capital)
  SELECT today_row.account_id, (now() AT TIME ZONE 'UTC')::date - 1, today_row.seed_capital
    FROM public.seed_capital_history today_row
    WHERE today_row.effective_date = (now() AT TIME ZONE 'UTC')::date
      AND EXISTS (
        SELECT 1 FROM public.seed_capital_history pending
          WHERE pending.account_id = today_row.account_id
            AND pending.effective_date > (now() AT TIME ZONE 'UTC')::date
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.seed_capital_history earlier
          WHERE earlier.account_id = today_row.account_id
            AND earlier.effective_date < (now() AT TIME ZONE 'UTC')::date
      );

DELETE FROM public.seed_capital_history today_row
  WHERE today_row.effective_date = (now() AT TIME ZONE 'UTC')::date
    AND EXISTS (
      SELECT 1 FROM public.seed_capital_history pending
        WHERE pending.account_id = today_row.account_id
          AND pending.effective_date > (now() AT TIME ZONE 'UTC')::date
    );

UPDATE public.seed_capital_history
  SET effective_date = (now() AT TIME ZONE 'UTC')::date
  WHERE effective_date > (now() AT TIME ZONE 'UTC')::date;
