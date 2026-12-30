-- CASO-016 FASE 02.1 — verificación de solo lectura DESPUÉS de aplicar la migración.
-- No modifica funciones ni datos. No aplicar la migración desde este archivo.

-- 1) Firmas vivas de historial y metadatos
SELECT
  p.proname,
  pg_get_function_identity_arguments(p.oid) AS args,
  p.prosecdef AS security_definer,
  p.proconfig AS config
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'get_sales_history_v2',
    'get_sales_metadata_v2',
    'get_sales_history_v3',
    'get_sales_metadata_v3',
    'sales_history_filtered_v3'
  )
ORDER BY p.proname, args;

-- 2) v2 debe seguir existiendo
SELECT p.proname, COUNT(*) AS versions
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN ('get_sales_history_v2', 'get_sales_metadata_v2')
GROUP BY p.proname
ORDER BY p.proname;

-- 3) Permisos de ejecución
SELECT
  p.proname,
  pg_get_function_identity_arguments(p.oid) AS args,
  r.rolname AS grantee,
  has_function_privilege(r.oid, p.oid, 'EXECUTE') AS can_execute
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
CROSS JOIN pg_roles r
WHERE n.nspname = 'public'
  AND p.proname IN (
    'get_sales_history_v3',
    'get_sales_metadata_v3',
    'sales_history_filtered_v3'
  )
  AND r.rolname IN ('authenticated', 'anon', 'PUBLIC')
ORDER BY p.proname, r.rolname;

-- Resultado esperado:
-- get_sales_history_v3 / get_sales_metadata_v3: authenticated = true; anon/PUBLIC = false
-- sales_history_filtered_v3: authenticated/anon/PUBLIC = false

-- 4) search_path y SECURITY DEFINER
SELECT
  p.proname,
  p.prosecdef AS security_definer,
  EXISTS (
    SELECT 1
    FROM unnest(COALESCE(p.proconfig, ARRAY[]::text[])) cfg
    WHERE cfg ILIKE 'search_path=%'
  ) AS has_search_path
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'get_sales_history_v3',
    'get_sales_metadata_v3',
    'sales_history_filtered_v3'
  )
ORDER BY p.proname;

-- 5) El auxiliar debe mencionar rol, perfil activo y sucursal asignada
SELECT
  (pg_get_functiondef(p.oid) ILIKE '%u.active IS DISTINCT FROM true%'
    OR pg_get_functiondef(p.oid) ILIKE '%active IS TRUE%') AS checks_active,
  (pg_get_functiondef(p.oid) ILIKE '%admin%manager%') AS checks_history_roles,
  (pg_get_functiondef(p.oid) ILIKE '%assigned_store_id%') AS checks_assigned_store,
  (pg_get_functiondef(p.oid) ILIKE '%card%') AS matches_card_as_pos
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname = 'sales_history_filtered_v3';

-- 6) Columnas usadas por la búsqueda y el alcance
SELECT table_name, column_name, data_type
FROM information_schema.columns
WHERE table_schema = 'public'
  AND (
    (table_name = 'users' AND column_name IN ('auth_user_id', 'company_id', 'role', 'active', 'assigned_store_id'))
    OR (table_name = 'customers' AND column_name IN ('id', 'company_id', 'name', 'phone'))
    OR (table_name = 'sales' AND column_name IN (
      'id', 'company_id', 'store_id', 'invoice_number', 'customer_id', 'customer_name',
      'created_at', 'payment_method', 'is_mixed_payment', 'krece_enabled', 'cashea_enabled'
    ))
    OR (table_name = 'sale_items' AND column_name IN ('sale_id', 'product_name', 'product_sku', 'product_id'))
    OR (table_name = 'sale_payments' AND column_name IN ('sale_id', 'payment_method'))
    OR (table_name = 'stores' AND column_name IN ('id', 'company_id'))
  )
ORDER BY table_name, column_name;
