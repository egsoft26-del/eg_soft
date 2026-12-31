-- ============================================================================
-- 45) تصفية حساب الطيار بانستا باي
--
-- الطيار بيسلّم فلوسه بالطريقة اللي هو دفع بيها: نقدي، محفظة، فيزا، أو انستا باي.
-- المبلغ كله بيدخل الإيراد زي ما هو، بس كل مبلغ بيتسجل بطريقته، فخانة النقدي في
-- الدرج مابتزيدش لما الطيار يدفع بمحفظة أو انستا باي.
--
-- النسخة القديمة (بدون p_instapay_amount) بتتشال عشان مايبقاش فيه نسختين.
-- ============================================================================
set search_path to public, extensions;

begin;

-- القيد على طريقة السداد كان بيسمح بـcash/card/wallet/driver_commission بس،
-- فانستا باي كان بيترفض من القاعدة نفسها. بنوسّعه يشمل الطرق اللي الشاشة بتعرضها.
alter table public.order_payments drop constraint if exists order_payments_payment_method_check;
alter table public.order_payments add constraint order_payments_payment_method_check
  check (payment_method = any (array['cash','card','wallet','instapay','bank_transfer','driver_commission']::text[]));

drop function if exists public.settle_delivery_driver(uuid, uuid, numeric, numeric, numeric);

CREATE OR REPLACE FUNCTION "public"."settle_delivery_driver"("p_business_day_id" "uuid", "p_driver_id" "uuid", "p_wallet_amount" numeric DEFAULT 0, "p_cash_amount" numeric DEFAULT 0, "p_card_amount" numeric DEFAULT 0, "p_instapay_amount" numeric DEFAULT 0) RETURNS "jsonb"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_order public.orders%rowtype;
  v_due numeric;
  v_commission numeric;
  v_commission_paid numeric;
  v_actual_due numeric;
  v_remaining numeric;
  v_wallet numeric := coalesce(p_wallet_amount, 0);
  v_cash numeric := coalesce(p_cash_amount, 0);
  v_card numeric := coalesce(p_card_amount, 0);
  v_instapay numeric := coalesce(p_instapay_amount, 0);
  v_take numeric;
  v_order_count integer := 0;
  v_total_due numeric := 0;
  v_commission_total numeric := 0;
  v_cancelled_commissions integer := 0;
BEGIN
  IF v_wallet < 0 OR v_cash < 0 OR v_card < 0 OR v_instapay < 0 THEN
    RAISE EXCEPTION 'مبالغ السداد لا يمكن أن تكون سالبة';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.business_days
    WHERE id = p_business_day_id AND status = 'open'
  ) THEN
    RAISE EXCEPTION 'يوم التشغيل غير موجود أو مغلق';
  END IF;

  SELECT
    count(*) FILTER (
      WHERE (o.status <> 'cancelled' AND o.paid_amount < o.total)
         OR (o.status = 'cancelled' AND greatest(
           coalesce(o.delivery_driver_commission_amount,0) - coalesce(cp.paid_commission,0), 0
         ) > 0)
    ),
    coalesce(sum(greatest(o.total - o.paid_amount, 0))
      FILTER (WHERE o.status <> 'cancelled' AND o.paid_amount < o.total), 0),
    coalesce(sum(
      CASE
        WHEN o.status = 'cancelled' THEN greatest(
          coalesce(o.delivery_driver_commission_amount,0) - coalesce(cp.paid_commission,0), 0
        )
        WHEN o.status <> 'cancelled' AND o.paid_amount < o.total THEN least(
          greatest(o.total - o.paid_amount, 0),
          greatest(coalesce(o.delivery_driver_commission_amount,0) - coalesce(cp.paid_commission,0), 0)
        )
        ELSE 0
      END
    ), 0)
  INTO v_order_count, v_total_due, v_commission_total
  FROM public.orders o
  LEFT JOIN LATERAL (
    SELECT coalesce(sum(op.amount),0) AS paid_commission
    FROM public.order_payments op
    WHERE op.order_id = o.id AND op.payment_method = 'driver_commission'
  ) cp ON true
  WHERE o.business_day_id = p_business_day_id
    AND o.delivery_driver_id = p_driver_id
    AND o.order_type = 'delivery'
    AND o.delivery_driver_received = true;

  v_total_due := round(v_total_due, 2);
  v_commission_total := round(v_commission_total, 2);
  v_actual_due := greatest(0, v_total_due - v_commission_total);

  IF v_order_count = 0 OR (v_total_due <= 0 AND v_commission_total <= 0) THEN
    RAISE EXCEPTION 'لا توجد أوردرات مفتوحة على هذا الطيار';
  END IF;

  IF (v_wallet + v_cash + v_card + v_instapay) + 0.01 < v_actual_due THEN
    RAISE EXCEPTION 'مجموع طرق السداد أقل من المستحق بعد خصم العمولة: %', v_actual_due;
  END IF;

  FOR v_order IN
    SELECT * FROM public.orders
    WHERE business_day_id = p_business_day_id
      AND delivery_driver_id = p_driver_id
      AND order_type = 'delivery'
      AND delivery_driver_received = true
      AND status = 'cancelled'
    ORDER BY created_at, order_number
    FOR UPDATE
  LOOP
    SELECT coalesce(sum(amount),0) INTO v_commission_paid
    FROM public.order_payments
    WHERE order_id = v_order.id AND payment_method = 'driver_commission';

    v_commission := greatest(
      coalesce(v_order.delivery_driver_commission_amount,0) - v_commission_paid, 0
    );

    IF v_commission > 0 THEN
      INSERT INTO public.order_payments(order_id, payment_method, amount, notes)
      VALUES (v_order.id, 'driver_commission', v_commission, 'عمولة مستحقة للطيار عن أوردر تم استلامه ثم إلغاؤه بعد خروجه');
      v_cancelled_commissions := v_cancelled_commissions + 1;
    END IF;
  END LOOP;

  FOR v_order IN
    SELECT * FROM public.orders
    WHERE business_day_id = p_business_day_id
      AND delivery_driver_id = p_driver_id
      AND order_type = 'delivery'
      AND delivery_driver_received = true
      AND status <> 'cancelled'
      AND paid_amount < total
    ORDER BY created_at, order_number
    FOR UPDATE
  LOOP
    v_due := round(greatest(v_order.total - v_order.paid_amount, 0), 2);

    SELECT coalesce(sum(amount),0) INTO v_commission_paid
    FROM public.order_payments
    WHERE order_id = v_order.id AND payment_method = 'driver_commission';

    v_commission := round(least(
      v_due,
      greatest(coalesce(v_order.delivery_driver_commission_amount,0) - v_commission_paid, 0)
    ), 2);
    v_remaining := greatest(0, v_due - v_commission);

    IF v_commission > 0 THEN
      INSERT INTO public.order_payments(order_id, payment_method, amount, notes)
      VALUES (v_order.id, 'driver_commission', v_commission, 'خصم عمولة الطيار عن استلام الأوردر');
    END IF;

    v_take := least(v_wallet, v_remaining);
    IF v_take > 0 THEN
      INSERT INTO public.order_payments(order_id, payment_method, amount, notes)
      VALUES (v_order.id, 'wallet', v_take, 'تصفية حساب الطيار');
      v_wallet := v_wallet - v_take;
      v_remaining := v_remaining - v_take;
    END IF;

    v_take := least(v_cash, v_remaining);
    IF v_take > 0 THEN
      INSERT INTO public.order_payments(order_id, payment_method, amount, notes)
      VALUES (v_order.id, 'cash', v_take, 'تصفية حساب الطيار');
      v_cash := v_cash - v_take;
      v_remaining := v_remaining - v_take;
    END IF;

    v_take := least(v_card, v_remaining);
    IF v_take > 0 THEN
      INSERT INTO public.order_payments(order_id, payment_method, amount, notes)
      VALUES (v_order.id, 'card', v_take, 'تصفية حساب الطيار');
      v_card := v_card - v_take;
      v_remaining := v_remaining - v_take;
    END IF;

    v_take := least(v_instapay, v_remaining);
    IF v_take > 0 THEN
      INSERT INTO public.order_payments(order_id, payment_method, amount, notes)
      VALUES (v_order.id, 'instapay', v_take, 'تصفية حساب الطيار');
      v_instapay := v_instapay - v_take;
      v_remaining := v_remaining - v_take;
    END IF;

    IF v_remaining > 0.01 THEN
      RAISE EXCEPTION 'تعذر توزيع مبلغ السداد على أوردرات الطيار';
    END IF;

    UPDATE public.orders
    SET paid_amount = total, status = 'paid', updated_at = now()
    WHERE id = v_order.id;
  END LOOP;

  RETURN jsonb_build_object(
    'driver_id', p_driver_id,
    'orders_closed', v_order_count - v_cancelled_commissions,
    'cancelled_commissions_settled', v_cancelled_commissions,
    'gross_due', v_total_due,
    'commission_total', v_commission_total,
    'total_settled', v_actual_due,
    'wallet', coalesce(p_wallet_amount, 0) - v_wallet,
    'cash', coalesce(p_cash_amount, 0) - v_cash,
    'card', coalesce(p_card_amount, 0) - v_card,
    'instapay', coalesce(p_instapay_amount, 0) - v_instapay,
    'change_wallet', v_wallet,
    'change_cash', v_cash,
    'change_card', v_card,
    'change_instapay', v_instapay,
    'change_total', v_wallet + v_cash + v_card + v_instapay
  );
END;
$$;


commit;
