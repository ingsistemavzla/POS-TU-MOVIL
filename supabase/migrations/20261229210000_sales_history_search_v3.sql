-- CASO-016 FASE 02.1: historial de ventas v3 con búsqueda y alcance de /sales.
-- Migración aditiva. Conserva get_sales_history_v2 y get_sales_metadata_v2.
-- No aplicar desde esta fase: solo propuesta versionada.
--
-- Acceso al historial (no a facturación):
-- - /sales: ProtectedRoute requiredRole=manager → admin y manager.
-- - cashier: CashierRouteGuard redirige a /pos.
-- - master_admin: el menú y el home lo excluyen de /sales. No se amplía aquí.
-- - admin: todas las sucursales de su empresa.
-- - manager: solo assigned_store_id. Sin sucursal asignada, no hay filas.
-- - Sin sucursal seleccionada: solo las sucursales autorizadas del rol.

CREATE OR REPLACE FUNCTION public.sales_history_filtered_v3(
    p_store_id UUID DEFAULT NULL,
    p_date_from TIMESTAMPTZ DEFAULT NULL,
    p_date_to TIMESTAMPTZ DEFAULT NULL,
    p_category TEXT DEFAULT NULL,
    p_search TEXT DEFAULT NULL,
    p_financing TEXT DEFAULT NULL,
    p_payment_method TEXT DEFAULT NULL
)
RETURNS SETOF public.sales
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_user_company_id UUID;
    v_role TEXT;
    v_active BOOLEAN;
    v_assigned_store_id UUID;
    v_search TEXT;
    v_search_like TEXT;
    v_phone TEXT;
    v_phone_query BOOLEAN := false;
    v_financing TEXT;
    v_payment TEXT;
BEGIN
    IF auth.uid() IS NULL THEN
        RETURN;
    END IF;

    SELECT u.company_id, u.role, u.active, u.assigned_store_id
    INTO v_user_company_id, v_role, v_active, v_assigned_store_id
    FROM public.users u
    WHERE u.auth_user_id = auth.uid()
    LIMIT 1;

    IF v_user_company_id IS NULL OR v_active IS DISTINCT FROM true THEN
        RETURN;
    END IF;

    -- Historial /sales: admin y manager. cashier y master_admin quedan fuera.
    IF v_role IS NULL OR v_role NOT IN ('admin', 'manager') THEN
        RETURN;
    END IF;

    IF v_role = 'manager' THEN
        IF v_assigned_store_id IS NULL THEN
            RETURN;
        END IF;
        IF p_store_id IS NOT NULL AND p_store_id <> v_assigned_store_id THEN
            RETURN;
        END IF;
        p_store_id := v_assigned_store_id;
    ELSIF p_store_id IS NOT NULL THEN
        IF NOT EXISTS (
            SELECT 1
            FROM public.stores st
            WHERE st.id = p_store_id
              AND st.company_id = v_user_company_id
        ) THEN
            RETURN;
        END IF;
    END IF;

    v_search := NULLIF(BTRIM(COALESCE(p_search, '')), '');
    IF v_search IS NOT NULL THEN
        v_search_like := '%' || REPLACE(REPLACE(REPLACE(v_search, '\', '\\'), '%', '\%'), '_', '\_') || '%';
        IF v_search ~ '^[0-9\s\-\(\)\+]+$' AND v_search ~ '[0-9]' THEN
            v_phone_query := true;
            v_phone := REGEXP_REPLACE(v_search, '[^0-9]', '', 'g');
        END IF;
    END IF;

    v_financing := NULLIF(LOWER(BTRIM(COALESCE(p_financing, ''))), '');
    IF v_financing = 'all' THEN
        v_financing := NULL;
    END IF;

    v_payment := NULLIF(LOWER(BTRIM(COALESCE(p_payment_method, ''))), '');
    IF v_payment = 'all' THEN
        v_payment := NULL;
    END IF;

    RETURN QUERY
    SELECT s.*
    FROM public.sales s
    WHERE s.company_id = v_user_company_id
      AND (p_store_id IS NULL OR s.store_id = p_store_id)
      AND (p_date_from IS NULL OR s.created_at >= p_date_from)
      AND (p_date_to IS NULL OR s.created_at <= p_date_to)
      AND (
        p_category IS NULL
        OR p_category = 'all'
        OR EXISTS (
          SELECT 1
          FROM public.sale_items si
          LEFT JOIN public.products p ON p.id = si.product_id
          WHERE si.sale_id = s.id
            AND p.category = p_category
        )
      )
      AND (
        v_financing IS NULL
        OR (v_financing = 'krece' AND COALESCE(s.krece_enabled, false) = true)
        OR (v_financing = 'cashea' AND COALESCE(s.cashea_enabled, false) = true AND COALESCE(s.krece_enabled, false) = false)
        OR (
          v_financing = 'contado'
          AND COALESCE(s.krece_enabled, false) = false
          AND COALESCE(s.cashea_enabled, false) = false
        )
      )
      AND (
        v_payment IS NULL
        OR (v_payment = 'mixed' AND COALESCE(s.is_mixed_payment, false) = true)
        OR (
          v_payment <> 'mixed'
          AND COALESCE(s.is_mixed_payment, false) = false
          AND (
            LOWER(COALESCE(s.payment_method, '')) = v_payment
            OR (v_payment = 'pos' AND LOWER(COALESCE(s.payment_method, '')) = 'card')
          )
        )
        OR (
          v_payment <> 'mixed'
          AND COALESCE(s.is_mixed_payment, false) = true
          AND EXISTS (
            SELECT 1
            FROM public.sale_payments spay
            WHERE spay.sale_id = s.id
              AND (
                LOWER(COALESCE(spay.payment_method, '')) = v_payment
                OR (v_payment = 'pos' AND LOWER(COALESCE(spay.payment_method, '')) = 'card')
              )
          )
        )
      )
      AND (
        v_search IS NULL
        OR s.invoice_number ILIKE v_search_like ESCAPE '\'
        OR COALESCE(s.customer_name, '') ILIKE v_search_like ESCAPE '\'
        OR EXISTS (
          SELECT 1
          FROM public.customers c
          WHERE c.id = s.customer_id
            AND c.company_id = v_user_company_id
            AND (
              COALESCE(c.name, '') ILIKE v_search_like ESCAPE '\'
              OR (
                v_phone_query
                AND v_phone <> ''
                AND REGEXP_REPLACE(COALESCE(c.phone, ''), '[^0-9]', '', 'g') LIKE ('%' || v_phone || '%')
              )
            )
        )
        OR EXISTS (
          SELECT 1
          FROM public.sale_items si
          LEFT JOIN public.products p ON p.id = si.product_id
          WHERE si.sale_id = s.id
            AND (
              COALESCE(si.product_name, '') ILIKE v_search_like ESCAPE '\'
              OR COALESCE(si.product_sku, '') ILIKE v_search_like ESCAPE '\'
              OR COALESCE(p.sku, '') ILIKE v_search_like ESCAPE '\'
            )
        )
      );
END;
$$;

REVOKE ALL ON FUNCTION public.sales_history_filtered_v3(UUID, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.sales_history_filtered_v3(UUID, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT) FROM anon;
REVOKE ALL ON FUNCTION public.sales_history_filtered_v3(UUID, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT) FROM authenticated;

CREATE OR REPLACE FUNCTION public.get_sales_history_v3(
    p_company_id UUID DEFAULT NULL,
    p_store_id UUID DEFAULT NULL,
    p_date_from TIMESTAMPTZ DEFAULT NULL,
    p_date_to TIMESTAMPTZ DEFAULT NULL,
    p_category TEXT DEFAULT NULL,
    p_search TEXT DEFAULT NULL,
    p_financing TEXT DEFAULT NULL,
    p_payment_method TEXT DEFAULT NULL,
    p_limit INTEGER DEFAULT 20,
    p_offset INTEGER DEFAULT 0
)
RETURNS SETOF JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_user_company_id UUID;
    v_limit INTEGER;
    v_offset INTEGER;
BEGIN
    IF auth.uid() IS NULL THEN
        RETURN;
    END IF;

    SELECT u.company_id
    INTO v_user_company_id
    FROM public.users u
    WHERE u.auth_user_id = auth.uid()
      AND u.active IS TRUE
    LIMIT 1;

    IF v_user_company_id IS NULL THEN
        RETURN;
    END IF;

    IF p_company_id IS NOT NULL AND p_company_id <> v_user_company_id THEN
        RETURN;
    END IF;

    v_limit := GREATEST(1, LEAST(COALESCE(p_limit, 20), 50));
    v_offset := GREATEST(0, COALESCE(p_offset, 0));

    RETURN QUERY
    WITH sales_page AS (
        SELECT s.*
        FROM public.sales_history_filtered_v3(
            p_store_id,
            p_date_from,
            p_date_to,
            p_category,
            p_search,
            p_financing,
            p_payment_method
        ) s
        ORDER BY s.created_at DESC, s.id DESC
        LIMIT v_limit
        OFFSET v_offset
    )
    SELECT jsonb_build_object(
        'id', sp.id,
        'invoice_number', sp.invoice_number,
        'created_at', sp.created_at,
        'created_at_fmt', to_char((sp.created_at AT TIME ZONE 'America/Caracas'), 'DD/MM/YYYY, HH24:MI'),
        'client_name', COALESCE(NULLIF(sp.customer_name, ''), 'Cliente General'),
        'client_doc', COALESCE(sp.customer_id_number, ''),
        'store_id', sp.store_id,
        'store_name', COALESCE(st.name, 'Tienda Principal'),
        'cashier_id', sp.cashier_id,
        'cashier_name', COALESCE(u.name, u.email, 'Cajero'),
        'total_usd', sp.total_usd,
        'subtotal_usd', COALESCE(sp.subtotal_usd, sp.total_usd),
        'tax_amount_usd', COALESCE(sp.tax_amount_usd, 0),
        'bcv_rate_used', COALESCE(sp.bcv_rate_used, 41.73),
        'total_bs', CASE
            WHEN sp.total_bs IS NOT NULL AND sp.total_bs > 0.01 THEN sp.total_bs
            WHEN sp.total_usd > 0 THEN ROUND(sp.total_usd * COALESCE(sp.bcv_rate_used, 1), 2)
            ELSE 0
        END,
        'krece_enabled', COALESCE(sp.krece_enabled, false),
        'krece_initial_amount_usd', COALESCE(sp.krece_initial_amount_usd, 0),
        'krece_financed_amount_usd', COALESCE(sp.krece_financed_amount_usd, 0),
        'krece_initial_percentage', CASE
            WHEN sp.total_usd > 0 AND sp.krece_initial_amount_usd > 0 THEN ROUND((sp.krece_initial_amount_usd / sp.total_usd) * 100, 0)
            ELSE 0
        END,
        'krece_initial_amount_bs', COALESCE(sp.krece_initial_amount_bs, 0),
        'krece_financed_amount_bs', COALESCE(sp.krece_financed_amount_bs, 0),
        'cashea_enabled', COALESCE(sp.cashea_enabled, false),
        'cashea_initial_amount_usd', COALESCE(sp.cashea_initial_amount_usd, 0),
        'cashea_financed_amount_usd', COALESCE(sp.cashea_financed_amount_usd, 0),
        'cashea_initial_percentage', CASE
            WHEN sp.total_usd > 0 AND sp.cashea_initial_amount_usd > 0 THEN ROUND((sp.cashea_initial_amount_usd / sp.total_usd) * 100, 0)
            ELSE 0
        END,
        'cashea_initial_amount_bs', COALESCE(sp.cashea_initial_amount_bs, 0),
        'cashea_financed_amount_bs', COALESCE(sp.cashea_financed_amount_bs, 0),
        'payment_method', CASE
            WHEN sp.payment_method = 'cash_usd' THEN 'Efectivo USD'
            WHEN sp.payment_method = 'zelle' THEN 'Zelle'
            WHEN sp.payment_method = 'binance' THEN 'Binance'
            WHEN sp.payment_method = 'cash_bs' THEN 'Efectivo Bs'
            WHEN sp.payment_method = 'pago_movil' THEN 'Pago Móvil'
            WHEN sp.payment_method = 'pos' OR sp.payment_method = 'card' THEN 'Punto de Venta'
            WHEN sp.payment_method = 'biopago' THEN 'Biopago'
            WHEN sp.payment_method = 'transfer_bs' THEN 'Transferencia Bs'
            ELSE sp.payment_method
        END,
        'financing_label', CASE
            WHEN COALESCE(sp.krece_enabled, false) = true THEN
                'KRECE ' || COALESCE(
                    sp.krece_initial_percentage::TEXT,
                    CASE
                        WHEN sp.total_usd > 0 AND sp.krece_initial_amount_usd > 0
                        THEN ROUND((sp.krece_initial_amount_usd / sp.total_usd) * 100, 0)::TEXT
                        ELSE '0'
                    END
                ) || '%'
            WHEN COALESCE(sp.cashea_enabled, false) = true THEN 'CASHEA'
            ELSE 'CONTADO'
        END,
        'is_mixed_payment', COALESCE(sp.is_mixed_payment, false),
        'notes', sp.notes,
        'items', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'sku', COALESCE(NULLIF(si.product_sku, ''), NULLIF(si.product_sku, 'N/A'), p.sku, p.barcode, 'N/A'),
                'name', si.product_name,
                'qty', si.qty,
                'price', si.price_usd,
                'subtotal', si.subtotal_usd,
                'category', p.category
            ))
            FROM public.sale_items si
            LEFT JOIN public.products p ON si.product_id = p.id
            WHERE si.sale_id = sp.id
        ), '[]'::jsonb)
    )
    FROM sales_page sp
    LEFT JOIN public.stores st ON sp.store_id = st.id
    LEFT JOIN public.users u ON sp.cashier_id = u.id
    ORDER BY sp.created_at DESC, sp.id DESC;

EXCEPTION
    WHEN OTHERS THEN
        RETURN NEXT jsonb_build_object('error', true, 'message', SQLERRM);
END;
$$;

CREATE OR REPLACE FUNCTION public.get_sales_metadata_v3(
    p_company_id UUID DEFAULT NULL,
    p_store_id UUID DEFAULT NULL,
    p_date_from TIMESTAMPTZ DEFAULT NULL,
    p_date_to TIMESTAMPTZ DEFAULT NULL,
    p_category TEXT DEFAULT NULL,
    p_search TEXT DEFAULT NULL,
    p_financing TEXT DEFAULT NULL,
    p_payment_method TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_user_company_id UUID;
    v_total_count INTEGER;
    v_total_amount_usd NUMERIC;
    v_total_amount_bs NUMERIC;
    v_category_stats JSONB;
BEGIN
    IF auth.uid() IS NULL THEN
        RETURN jsonb_build_object('error', true, 'message', 'Usuario no autenticado');
    END IF;

    SELECT u.company_id
    INTO v_user_company_id
    FROM public.users u
    WHERE u.auth_user_id = auth.uid()
      AND u.active IS TRUE
    LIMIT 1;

    IF v_user_company_id IS NULL THEN
        RETURN jsonb_build_object('error', true, 'message', 'Usuario no autenticado o inactivo');
    END IF;

    IF p_company_id IS NOT NULL AND p_company_id <> v_user_company_id THEN
        RETURN jsonb_build_object(
            'total_count', 0,
            'total_amount_usd', 0,
            'total_amount_bs', 0,
            'average_amount_usd', 0,
            'category_stats', jsonb_build_object(
                'phones', jsonb_build_object('units', 0, 'amount_usd', 0, 'amount_bs', 0),
                'accessories', jsonb_build_object('units', 0, 'amount_usd', 0, 'amount_bs', 0),
                'technical_service', jsonb_build_object('units', 0, 'amount_usd', 0, 'amount_bs', 0)
            )
        );
    END IF;

    SELECT COUNT(*),
           COALESCE(SUM(s.total_usd), 0),
           COALESCE(SUM(
             CASE
               WHEN s.total_bs IS NOT NULL AND s.total_bs > 0.01 THEN s.total_bs
               WHEN s.total_usd > 0 THEN s.total_usd * COALESCE(s.bcv_rate_used, 41.73)
               ELSE 0
             END
           ), 0)
    INTO v_total_count, v_total_amount_usd, v_total_amount_bs
    FROM public.sales_history_filtered_v3(
        p_store_id,
        p_date_from,
        p_date_to,
        p_category,
        p_search,
        p_financing,
        p_payment_method
    ) s;

    SELECT jsonb_build_object(
        'phones', jsonb_build_object(
            'units', COALESCE(SUM(CASE WHEN p.category = 'phones' THEN si.qty ELSE 0 END), 0),
            'amount_usd', COALESCE(SUM(CASE WHEN p.category = 'phones' THEN si.subtotal_usd ELSE 0 END), 0),
            'amount_bs', COALESCE(SUM(CASE WHEN p.category = 'phones' THEN si.subtotal_usd * COALESCE(s.bcv_rate_used, 41.73) ELSE 0 END), 0)
        ),
        'accessories', jsonb_build_object(
            'units', COALESCE(SUM(CASE WHEN p.category = 'accessories' THEN si.qty ELSE 0 END), 0),
            'amount_usd', COALESCE(SUM(CASE WHEN p.category = 'accessories' THEN si.subtotal_usd ELSE 0 END), 0),
            'amount_bs', COALESCE(SUM(CASE WHEN p.category = 'accessories' THEN si.subtotal_usd * COALESCE(s.bcv_rate_used, 41.73) ELSE 0 END), 0)
        ),
        'technical_service', jsonb_build_object(
            'units', COALESCE(SUM(CASE WHEN p.category = 'technical_service' THEN si.qty ELSE 0 END), 0),
            'amount_usd', COALESCE(SUM(CASE WHEN p.category = 'technical_service' THEN si.subtotal_usd ELSE 0 END), 0),
            'amount_bs', COALESCE(SUM(CASE WHEN p.category = 'technical_service' THEN si.subtotal_usd * COALESCE(s.bcv_rate_used, 41.73) ELSE 0 END), 0)
        )
    )
    INTO v_category_stats
    FROM public.sales_history_filtered_v3(
        p_store_id,
        p_date_from,
        p_date_to,
        p_category,
        p_search,
        p_financing,
        p_payment_method
    ) s
    INNER JOIN public.sale_items si ON s.id = si.sale_id
    LEFT JOIN public.products p ON si.product_id = p.id
    WHERE (
        p_category IS NULL
        OR p_category = 'all'
        OR p.category = p_category
    );

    RETURN jsonb_build_object(
        'total_count', COALESCE(v_total_count, 0),
        'total_amount_usd', COALESCE(v_total_amount_usd, 0),
        'total_amount_bs', COALESCE(v_total_amount_bs, 0),
        'average_amount_usd', CASE WHEN COALESCE(v_total_count, 0) > 0 THEN v_total_amount_usd / v_total_count ELSE 0 END,
        'category_stats', COALESCE(v_category_stats, jsonb_build_object(
            'phones', jsonb_build_object('units', 0, 'amount_usd', 0, 'amount_bs', 0),
            'accessories', jsonb_build_object('units', 0, 'amount_usd', 0, 'amount_bs', 0),
            'technical_service', jsonb_build_object('units', 0, 'amount_usd', 0, 'amount_bs', 0)
        ))
    );
EXCEPTION
    WHEN OTHERS THEN
        RETURN jsonb_build_object('error', true, 'message', SQLERRM);
END;
$$;

REVOKE ALL ON FUNCTION public.get_sales_history_v3(
    UUID, UUID, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT, INTEGER, INTEGER
) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_sales_history_v3(
    UUID, UUID, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT, INTEGER, INTEGER
) FROM anon;
GRANT EXECUTE ON FUNCTION public.get_sales_history_v3(
    UUID, UUID, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT, INTEGER, INTEGER
) TO authenticated;

REVOKE ALL ON FUNCTION public.get_sales_metadata_v3(
    UUID, UUID, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT
) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_sales_metadata_v3(
    UUID, UUID, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT
) FROM anon;
GRANT EXECUTE ON FUNCTION public.get_sales_metadata_v3(
    UUID, UUID, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT
) TO authenticated;

COMMENT ON FUNCTION public.sales_history_filtered_v3 IS
'Auxiliar interna del historial v3. No ejecutable por PUBLIC, anon ni authenticated.';

COMMENT ON FUNCTION public.get_sales_history_v3 IS
'Historial /sales con búsqueda. Alcance por sesión, perfil activo, rol y sucursales autorizadas. No devuelve teléfonos.';

COMMENT ON FUNCTION public.get_sales_metadata_v3 IS
'Conteos y totales del historial v3 con el mismo alcance y filtros que get_sales_history_v3.';
