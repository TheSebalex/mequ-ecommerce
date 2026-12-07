-- =====================================================================
--  PROCEDIMIENTOS DE NEGOCIO (T-SQL). Portan las funciones plpgsql
--  fn_* del esquema PostgreSQL. Convención:
--    * retorno -> parámetro OUTPUT (la API lo lee con tedious/mssql)
--    * errores -> THROW 500xx (mensaje en español, igual que RAISE EXCEPTION)
--    * cada uno abre su transacción si no hay una y usa XACT_ABORT
--  Códigos: 50001 no existe | 50002 estado inválido | 50003 regla de negocio
--           50010 crédito bancario ya usado (equivale a unique_violation)
-- =====================================================================
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

-- Siguiente número de documento sin huecos (bloquea la fila de la serie)
CREATE OR ALTER PROCEDURE dbo.usp_next_document_number
  @tenant uniqueidentifier, @type nvarchar(20), @series nvarchar(10) = N'A', @n bigint OUTPUT
AS
BEGIN
  SET NOCOUNT ON; SET XACT_ABORT ON;
  DECLARE @own bit = IIF(@@TRANCOUNT = 0, 1, 0);
  IF @own = 1 BEGIN TRAN;
  IF NOT EXISTS (SELECT 1 FROM dbo.document_sequences WITH (UPDLOCK, HOLDLOCK)
                 WHERE tenant_id = @tenant AND document_type = @type AND series = @series)
    INSERT INTO dbo.document_sequences (tenant_id, document_type, series) VALUES (@tenant, @type, @series);
  UPDATE dbo.document_sequences SET @n = next_number, next_number = next_number + 1
   WHERE tenant_id = @tenant AND document_type = @type AND series = @series;
  IF @own = 1 COMMIT;
END
GO

-- Compromete stock para las líneas de una orden de despacho que aún no lo tengan
CREATE OR ALTER PROCEDURE dbo.usp_commit_fulfillment_order
  @fo uniqueidentifier, @expires datetimeoffset(3), @n int OUTPUT
AS
BEGIN
  SET NOCOUNT ON; SET XACT_ABORT ON;
  DECLARE @ids TABLE (id uniqueidentifier);
  INSERT INTO dbo.inventory_commitments (tenant_id, order_id, fulfillment_order_line_id, variant_id,
                                         location_id, quantity, expires_at)
  OUTPUT inserted.id INTO @ids
  SELECT fo.tenant_id, fo.order_id, fol.id, fol.variant_id, fo.assigned_location_id,
         fol.quantity - fol.fulfilled_quantity, @expires
  FROM dbo.fulfillment_order_lines fol
  JOIN dbo.fulfillment_orders fo ON fo.id = fol.fulfillment_order_id
  JOIN dbo.product_variants v ON v.id = fol.variant_id
  JOIN dbo.products p ON p.id = v.product_id AND p.track_inventory = 1
  WHERE fo.id = @fo AND fol.quantity > fol.fulfilled_quantity
    AND NOT EXISTS (SELECT 1 FROM dbo.inventory_commitments c
                    WHERE c.fulfillment_order_line_id = fol.id AND c.status = N'active');
  SELECT @n = COUNT(*) FROM @ids;
END
GO

-- Recalcula payment_status (con devoluciones). Al quedar pagado: el apartado provisional
-- pasa a firme y las órdenes de despacho que esperaban el pago se liberan.
CREATE OR ALTER PROCEDURE dbo.usp_refresh_order_payment
  @order uniqueidentifier, @new_status nvarchar(20) OUTPUT
AS
BEGIN
  SET NOCOUNT ON; SET XACT_ABORT ON;
  DECLARE @own bit = IIF(@@TRANCOUNT = 0, 1, 0);
  IF @own = 1 BEGIN TRAN;
  DECLARE @old nvarchar(20), @total decimal(20,4), @paid_in decimal(20,4), @refunded decimal(20,4);
  SELECT @old = payment_status, @total = total
    FROM dbo.orders WITH (UPDLOCK, ROWLOCK) WHERE id = @order;
  IF @old IS NULL THROW 50001, N'Pedido inexistente', 1;

  SELECT @paid_in   = COALESCE(SUM(CASE WHEN kind = N'payment' THEN amount_order_currency END), 0),
         @refunded  = COALESCE(SUM(CASE WHEN kind = N'refund'  THEN amount_order_currency END), 0)
    FROM dbo.payments WHERE order_id = @order AND status = N'confirmed';

  SET @new_status = CASE
    WHEN @refunded > 0 AND @refunded >= @paid_in - 0.005 THEN N'refunded'
    WHEN @refunded > 0 THEN N'partially_refunded'
    WHEN @paid_in >= @total - 0.005 AND @total > 0 THEN N'paid'
    WHEN @paid_in > 0 THEN N'partial'
    WHEN EXISTS (SELECT 1 FROM dbo.payments WHERE order_id = @order AND status = N'pending_verification')
      THEN N'pending_verification'
    ELSE N'unpaid' END;

  UPDATE dbo.orders SET payment_status = @new_status,
         status = CASE WHEN @new_status = N'paid' AND status = N'pending' THEN N'confirmed'
                       WHEN @new_status = N'paid' AND fulfillment_status = N'fulfilled'
                            AND status NOT IN (N'cancelled') THEN N'completed'
                       ELSE status END
   WHERE id = @order;

  IF @new_status = N'paid' AND @old <> N'paid'
  BEGIN
    UPDATE dbo.inventory_commitments SET expires_at = NULL WHERE order_id = @order AND status = N'active';
    DECLARE @held TABLE (id uniqueidentifier PRIMARY KEY);
    INSERT INTO @held SELECT id FROM dbo.fulfillment_orders
      WHERE order_id = @order AND hold_reason IN (N'awaiting_payment', N'payment_expired');
    DECLARE @fo uniqueidentifier, @c int;
    WHILE EXISTS (SELECT 1 FROM @held)
    BEGIN
      SELECT TOP 1 @fo = id FROM @held;
      EXEC dbo.usp_commit_fulfillment_order @fo, NULL, @c OUTPUT;     -- re-apartar si había vencido
      UPDATE dbo.fulfillment_orders SET status = N'open', hold_reason = NULL WHERE id = @fo;
      DELETE FROM @held WHERE id = @fo;
    END
  END
  IF @own = 1 COMMIT;
END
GO

-- Recalcula fulfillment_status del pedido desde sus órdenes de despacho
CREATE OR ALTER PROCEDURE dbo.usp_refresh_order_fulfillment
  @order uniqueidentifier, @st nvarchar(20) OUTPUT
AS
BEGIN
  SET NOCOUNT ON; SET XACT_ABORT ON;
  DECLARE @total_q decimal(14,3), @done_q decimal(14,3);
  SELECT @total_q = COALESCE(SUM(fol.quantity), 0), @done_q = COALESCE(SUM(fol.fulfilled_quantity), 0)
    FROM dbo.fulfillment_order_lines fol
    JOIN dbo.fulfillment_orders fo ON fo.id = fol.fulfillment_order_id
   WHERE fo.order_id = @order AND fo.status <> N'cancelled';
  SET @st = CASE WHEN @total_q > 0 AND @done_q >= @total_q THEN N'fulfilled'
                 WHEN @done_q > 0 THEN N'partial' ELSE N'unfulfilled' END;
  UPDATE dbo.orders SET fulfillment_status = @st,
         status = CASE WHEN @st = N'fulfilled' AND payment_status IN (N'paid', N'partially_refunded')
                       THEN N'completed' ELSE status END,
         completed_at = CASE WHEN @st = N'fulfilled' AND payment_status IN (N'paid', N'partially_refunded')
                             THEN COALESCE(completed_at, SYSDATETIMEOFFSET()) ELSE completed_at END
   WHERE id = @order;
END
GO

-- ENRUTAMIENTO (Shopify "order routing"): crea las órdenes de despacho del pedido.
--  in_store / dine_in -> la sede donde se vendió
--  pickup             -> la sede elegida; si no tiene stock queda esperando un traslado
--  shipping / local_delivery -> reglas: una sola sede que cubra todo (minimize_splits),
--     la más cercana (closest_location) y la prioridad de cada sede; si nadie cubre
--     todo, se divide por línea.
-- Pedidos online sin pagar: el stock queda comprometido con vencimiento y la orden
-- de despacho en espera de pago (no se prepara hasta que el banco confirme).
CREATE OR ALTER PROCEDURE dbo.usp_route_order
  @order uniqueidentifier, @n_fo int OUTPUT
AS
BEGIN
  SET NOCOUNT ON; SET XACT_ABORT ON;
  DECLARE @own bit = IIF(@@TRANCOUNT = 0, 1, 0);
  IF @own = 1 BEGIN TRAN;

  DECLARE @tenant uniqueidentifier, @number bigint, @pay_status nvarchar(20), @due datetimeoffset(3),
          @ftype nvarchar(20), @pickup uniqueidentifier, @sale_loc uniqueidentifier, @ship nvarchar(max),
          @msg nvarchar(400);
  SELECT @tenant = tenant_id, @number = number, @pay_status = payment_status, @due = payment_due_at,
         @ftype = fulfillment_type, @pickup = pickup_location_id, @sale_loc = location_id,
         @ship = shipping_address
    FROM dbo.orders WITH (UPDLOCK, ROWLOCK) WHERE id = @order;
  IF @tenant IS NULL THROW 50001, N'Pedido inexistente', 1;
  IF EXISTS (SELECT 1 FROM dbo.fulfillment_orders WHERE order_id = @order AND status <> N'cancelled')
  BEGIN
    SET @msg = CONCAT(N'El pedido ', @number, N' ya fue enrutado'); THROW 50002, @msg, 1;
  END

  DECLARE @reserve int, @allow_no_stock bit, @default_loc uniqueidentifier;
  SELECT @reserve = reservation_minutes, @allow_no_stock = allow_sales_without_stock,
         @default_loc = default_location_id
    FROM dbo.tenant_settings WHERE tenant_id = @tenant;

  DECLARE @expires datetimeoffset(3) =
    CASE WHEN @pay_status = N'paid' OR @due IS NOT NULL OR @ftype IN (N'in_store', N'dine_in') THEN NULL
         ELSE DATEADD(minute, COALESCE(@reserve, 30), SYSDATETIMEOFFSET()) END;
  DECLARE @hold nvarchar(30) = CASE WHEN @expires IS NOT NULL THEN N'awaiting_payment' END;

  -- Reglas activas (por defecto: minimizar divisiones + prioridad de sede)
  DECLARE @split_min bit = IIF(NOT EXISTS (SELECT 1 FROM dbo.order_routing_rules WHERE tenant_id = @tenant)
                               OR EXISTS (SELECT 1 FROM dbo.order_routing_rules
                                          WHERE tenant_id = @tenant AND is_active = 1 AND [rule] = N'minimize_splits'), 1, 0);
  DECLARE @closest bit = IIF(EXISTS (SELECT 1 FROM dbo.order_routing_rules
                                     WHERE tenant_id = @tenant AND is_active = 1 AND [rule] = N'closest_location'), 1, 0);
  DECLARE @lat float = TRY_CAST(JSON_VALUE(@ship, '$.latitude') AS float),
          @lng float = TRY_CAST(JSON_VALUE(@ship, '$.longitude') AS float);
  DECLARE @fo uniqueidentifier, @loc uniqueidentifier, @n int = 0, @c int;

  IF @ftype IN (N'in_store', N'dine_in', N'pickup')
  BEGIN
    SET @loc = CASE WHEN @ftype = N'pickup' THEN @pickup ELSE COALESCE(@sale_loc, @default_loc) END;
    IF @loc IS NULL
    BEGIN
      SET @msg = CONCAT(N'El pedido ', @number, N' no tiene sede asignada'); THROW 50003, @msg, 1;
    END
    -- Retiro sin stock suficiente en esa tienda -> esperar traslado
    IF @ftype = N'pickup' AND EXISTS (
         SELECT 1 FROM dbo.order_items oi
         JOIN dbo.product_variants v ON v.id = oi.variant_id
         JOIN dbo.products p ON p.id = v.product_id AND p.track_inventory = 1
         LEFT JOIN dbo.inventory_levels il ON il.variant_id = oi.variant_id AND il.location_id = @loc
         WHERE oi.order_id = @order AND oi.is_gift_card = 0 AND COALESCE(il.available, 0) < oi.quantity)
      SET @hold = N'awaiting_transfer';

    SET @fo = NEWID();
    INSERT INTO dbo.fulfillment_orders (id, tenant_id, order_id, assigned_location_id, delivery_method,
                                        status, hold_reason, routed_by)
    VALUES (@fo, @tenant, @order, @loc, @ftype,
            CASE WHEN @hold IS NULL THEN N'open' ELSE N'on_hold' END, @hold,
            CASE WHEN @ftype = N'pickup' THEN N'rules' ELSE N'pos' END);
    INSERT INTO dbo.fulfillment_order_lines (tenant_id, fulfillment_order_id, order_item_id, variant_id, quantity)
    SELECT @tenant, @fo, oi.id, oi.variant_id, oi.quantity
      FROM dbo.order_items oi WHERE oi.order_id = @order AND oi.is_gift_card = 0;
    EXEC dbo.usp_commit_fulfillment_order @fo, @expires, @c OUTPUT;
    SET @n_fo = 1;
    IF @own = 1 COMMIT;
    RETURN;
  END

  -- Envío o delivery: ¿una sola sede cubre todo?
  SET @loc = NULL;
  IF @split_min = 1
  BEGIN
    SELECT TOP 1 @loc = l.id
    FROM dbo.locations l
    CROSS APPLY (SELECT CASE WHEN @closest = 1 AND @lat IS NOT NULL AND l.latitude IS NOT NULL
                             THEN POWER(l.latitude - @lat, 2) + POWER(l.longitude - @lng, 2) END AS dist) d
    WHERE l.tenant_id = @tenant AND l.is_active = 1 AND l.fulfills_online = 1
      AND ((@ftype = N'shipping' AND l.ships_orders = 1) OR (@ftype = N'local_delivery' AND l.local_delivery = 1))
      AND NOT EXISTS (
        SELECT 1 FROM dbo.order_items oi
        JOIN dbo.product_variants v ON v.id = oi.variant_id
        JOIN dbo.products p ON p.id = v.product_id AND p.track_inventory = 1
        LEFT JOIN dbo.inventory_levels il ON il.variant_id = oi.variant_id AND il.location_id = l.id
        WHERE oi.order_id = @order AND oi.is_gift_card = 0 AND COALESCE(il.available, 0) < oi.quantity)
    ORDER BY CASE WHEN d.dist IS NULL THEN 1 ELSE 0 END, d.dist, l.routing_priority, l.created_at;
  END

  DECLARE @it_id uniqueidentifier, @it_var uniqueidentifier, @it_qty decimal(14,3), @line_loc uniqueidentifier;
  DECLARE items CURSOR LOCAL STATIC FORWARD_ONLY FOR
    SELECT oi.id, oi.variant_id, oi.quantity FROM dbo.order_items oi
     WHERE oi.order_id = @order AND oi.is_gift_card = 0 ORDER BY oi.id;
  OPEN items;
  FETCH NEXT FROM items INTO @it_id, @it_var, @it_qty;
  WHILE @@FETCH_STATUS = 0
  BEGIN
    -- Sede de la línea: la única que cubre todo, o la mejor con stock, o la prioritaria
    SET @line_loc = @loc;
    IF @line_loc IS NULL
    BEGIN
      SELECT TOP 1 @line_loc = l.id
      FROM dbo.locations l
      LEFT JOIN dbo.inventory_levels il ON il.location_id = l.id AND il.variant_id = @it_var
      LEFT JOIN dbo.product_variants v ON v.id = @it_var
      LEFT JOIN dbo.products p ON p.id = v.product_id
      CROSS APPLY (SELECT CASE WHEN @closest = 1 AND @lat IS NOT NULL AND l.latitude IS NOT NULL
                               THEN POWER(l.latitude - @lat, 2) + POWER(l.longitude - @lng, 2) END AS dist) d
      WHERE l.tenant_id = @tenant AND l.is_active = 1 AND l.fulfills_online = 1
        AND ((@ftype = N'shipping' AND l.ships_orders = 1) OR (@ftype = N'local_delivery' AND l.local_delivery = 1))
      ORDER BY CASE WHEN COALESCE(p.track_inventory, 0) = 0 OR COALESCE(il.available, 0) >= @it_qty THEN 0 ELSE 1 END,
               CASE WHEN d.dist IS NULL THEN 1 ELSE 0 END, d.dist, l.routing_priority, l.created_at;
    END
    IF @line_loc IS NULL
    BEGIN
      CLOSE items; DEALLOCATE items;
      SET @msg = CONCAT(N'No hay sedes que despachen ', @ftype, N' para el pedido ', @number); THROW 50003, @msg, 1;
    END

    SET @fo = NULL;
    SELECT @fo = id FROM dbo.fulfillment_orders
     WHERE order_id = @order AND assigned_location_id = @line_loc AND status <> N'cancelled';
    IF @fo IS NULL
    BEGIN
      SET @fo = NEWID();
      INSERT INTO dbo.fulfillment_orders (id, tenant_id, order_id, assigned_location_id, delivery_method,
                                          status, hold_reason, routed_by)
      VALUES (@fo, @tenant, @order, @line_loc, @ftype,
              CASE WHEN @hold IS NULL THEN N'open' ELSE N'on_hold' END, @hold, N'rules');
      SET @n = @n + 1;
    END
    INSERT INTO dbo.fulfillment_order_lines (tenant_id, fulfillment_order_id, order_item_id, variant_id, quantity)
    VALUES (@tenant, @fo, @it_id, @it_var, @it_qty);

    FETCH NEXT FROM items INTO @it_id, @it_var, @it_qty;
  END
  CLOSE items; DEALLOCATE items;

  DECLARE @fos TABLE (id uniqueidentifier PRIMARY KEY);
  INSERT INTO @fos SELECT id FROM dbo.fulfillment_orders WHERE order_id = @order AND status <> N'cancelled';
  WHILE EXISTS (SELECT 1 FROM @fos)
  BEGIN
    SELECT TOP 1 @fo = id FROM @fos;
    EXEC dbo.usp_commit_fulfillment_order @fo, @expires, @c OUTPUT;
    DELETE FROM @fos WHERE id = @fo;
  END

  -- Sin stock en ninguna sede y no se permite sobreventa -> en espera
  IF COALESCE(@allow_no_stock, 0) = 0
    UPDATE fo SET status = N'on_hold', hold_reason = N'insufficient_stock'
    FROM dbo.fulfillment_orders fo
    WHERE fo.order_id = @order AND EXISTS (
      SELECT 1 FROM dbo.inventory_levels il
      JOIN dbo.inventory_commitments c ON c.variant_id = il.variant_id AND c.location_id = il.location_id
      WHERE c.order_id = @order AND il.location_id = fo.assigned_location_id AND il.available < 0);

  SET @n_fo = @n;
  IF @own = 1 COMMIT;
END
GO

-- DESPACHO: entrega en mostrador, retiro del cliente o envío con guía.
-- Aquí (no al vender) baja el on_hand y se libera el compromiso.
CREATE OR ALTER PROCEDURE dbo.usp_fulfill
  @fo uniqueidentifier, @carrier nvarchar(50) = NULL, @tracking nvarchar(100) = NULL,
  @actor uniqueidentifier = NULL, @fulfillment_id uniqueidentifier OUTPUT
AS
BEGIN
  SET NOCOUNT ON; SET XACT_ABORT ON;
  DECLARE @own bit = IIF(@@TRANCOUNT = 0, 1, 0);
  IF @own = 1 BEGIN TRAN;
  DECLARE @tenant uniqueidentifier, @order uniqueidentifier, @loc uniqueidentifier,
          @status nvarchar(20), @hold nvarchar(30), @msg nvarchar(400);
  SELECT @tenant = tenant_id, @order = order_id, @loc = assigned_location_id, @status = status, @hold = hold_reason
    FROM dbo.fulfillment_orders WITH (UPDLOCK, ROWLOCK) WHERE id = @fo;
  IF @tenant IS NULL THROW 50001, N'Orden de despacho inexistente', 1;
  IF @status IN (N'fulfilled', N'cancelled')
  BEGIN SET @msg = CONCAT(N'La orden de despacho ya está ', @status); THROW 50002, @msg, 1; END
  IF @status = N'on_hold'
  BEGIN SET @msg = CONCAT(N'En espera (', @hold, N'): no se puede despachar'); THROW 50002, @msg, 1; END

  SET @fulfillment_id = NEWID();
  INSERT INTO dbo.fulfillments (id, tenant_id, fulfillment_order_id, location_id, carrier, tracking_number, created_by)
  VALUES (@fulfillment_id, @tenant, @fo, @loc, @carrier, @tracking, @actor);

  DECLARE @ln uniqueidentifier, @var uniqueidentifier, @qty decimal(14,3), @done decimal(14,3), @track bit;
  DECLARE lines CURSOR LOCAL STATIC FORWARD_ONLY FOR
    SELECT fol.id, fol.variant_id, fol.quantity, fol.fulfilled_quantity, COALESCE(p.track_inventory, 0)
      FROM dbo.fulfillment_order_lines fol
      LEFT JOIN dbo.product_variants v ON v.id = fol.variant_id
      LEFT JOIN dbo.products p ON p.id = v.product_id
     WHERE fol.fulfillment_order_id = @fo AND fol.quantity > fol.fulfilled_quantity;
  OPEN lines;
  FETCH NEXT FROM lines INTO @ln, @var, @qty, @done, @track;
  WHILE @@FETCH_STATUS = 0
  BEGIN
    INSERT INTO dbo.fulfillment_lines (tenant_id, fulfillment_id, fulfillment_order_line_id, quantity)
    VALUES (@tenant, @fulfillment_id, @ln, @qty - @done);
    UPDATE dbo.fulfillment_order_lines SET fulfilled_quantity = quantity WHERE id = @ln;
    IF @track = 1
    BEGIN
      INSERT INTO dbo.inventory_movements (tenant_id, variant_id, location_id, movement_type, quantity,
                                           reference_type, reference_id, created_by)
      VALUES (@tenant, @var, @loc, N'sale', -(@qty - @done), N'order', @order, @actor);
      UPDATE dbo.inventory_commitments SET status = N'fulfilled'
       WHERE fulfillment_order_line_id = @ln AND status = N'active';
    END
    FETCH NEXT FROM lines INTO @ln, @var, @qty, @done, @track;
  END
  CLOSE lines; DEALLOCATE lines;

  UPDATE dbo.fulfillment_orders SET status = N'fulfilled', fulfilled_at = SYSDATETIMEOFFSET() WHERE id = @fo;
  DECLARE @st nvarchar(20);
  EXEC dbo.usp_refresh_order_fulfillment @order, @st OUTPUT;
  IF @own = 1 COMMIT;
END
GO

-- TRASLADOS: salida del origen (on_hand -) y entrada al destino (on_hand +).
CREATE OR ALTER PROCEDURE dbo.usp_ship_transfer @transfer uniqueidentifier, @actor uniqueidentifier = NULL
AS
BEGIN
  SET NOCOUNT ON; SET XACT_ABORT ON;
  DECLARE @own bit = IIF(@@TRANCOUNT = 0, 1, 0);
  IF @own = 1 BEGIN TRAN;
  DECLARE @tenant uniqueidentifier, @number nvarchar(30), @status nvarchar(20), @origin uniqueidentifier, @msg nvarchar(400);
  SELECT @tenant = tenant_id, @number = number, @status = status, @origin = origin_id
    FROM dbo.stock_transfers WITH (UPDLOCK, ROWLOCK) WHERE id = @transfer;
  IF @tenant IS NULL THROW 50001, N'Traslado inexistente', 1;
  IF @status <> N'draft'
  BEGIN SET @msg = CONCAT(N'El traslado ', @number, N' está ', @status); THROW 50002, @msg, 1; END
  INSERT INTO dbo.inventory_movements (tenant_id, variant_id, location_id, movement_type, quantity,
                                       reference_type, reference_id, created_by)
  SELECT @tenant, l.variant_id, @origin, N'transfer_out', -l.quantity, N'transfer', @transfer, @actor
    FROM dbo.stock_transfer_lines l WHERE l.transfer_id = @transfer;
  UPDATE dbo.stock_transfers SET status = N'in_transit', shipped_at = SYSDATETIMEOFFSET() WHERE id = @transfer;
  IF @own = 1 COMMIT;
END
GO

-- Al recibir un traslado hecho para un retiro, la orden de despacho se libera.
CREATE OR ALTER PROCEDURE dbo.usp_receive_transfer @transfer uniqueidentifier, @actor uniqueidentifier = NULL
AS
BEGIN
  SET NOCOUNT ON; SET XACT_ABORT ON;
  DECLARE @own bit = IIF(@@TRANCOUNT = 0, 1, 0);
  IF @own = 1 BEGIN TRAN;
  DECLARE @tenant uniqueidentifier, @number nvarchar(30), @status nvarchar(20), @dest uniqueidentifier, @msg nvarchar(400);
  SELECT @tenant = tenant_id, @number = number, @status = status, @dest = destination_id
    FROM dbo.stock_transfers WITH (UPDLOCK, ROWLOCK) WHERE id = @transfer;
  IF @tenant IS NULL THROW 50001, N'Traslado inexistente', 1;
  IF @status <> N'in_transit'
  BEGIN SET @msg = CONCAT(N'El traslado ', @number, N' está ', @status); THROW 50002, @msg, 1; END
  INSERT INTO dbo.inventory_movements (tenant_id, variant_id, location_id, movement_type, quantity,
                                       reference_type, reference_id, created_by)
  SELECT @tenant, l.variant_id, @dest, N'transfer_in', l.quantity, N'transfer', @transfer, @actor
    FROM dbo.stock_transfer_lines l WHERE l.transfer_id = @transfer;
  UPDATE dbo.stock_transfer_lines SET quantity_received = quantity WHERE transfer_id = @transfer;
  UPDATE dbo.stock_transfers SET status = N'received', received_at = SYSDATETIMEOFFSET() WHERE id = @transfer;

  -- Liberar retiros que esperaban este stock (si ya alcanza)
  UPDATE fo
     SET status = CASE WHEN o.payment_status = N'paid' OR o.payment_due_at IS NOT NULL THEN N'open' ELSE N'on_hold' END,
         hold_reason = CASE WHEN o.payment_status = N'paid' OR o.payment_due_at IS NOT NULL THEN NULL
                            ELSE N'awaiting_payment' END
    FROM dbo.fulfillment_orders fo
    JOIN dbo.orders o ON o.id = fo.order_id
   WHERE fo.hold_reason = N'awaiting_transfer' AND fo.assigned_location_id = @dest
     AND NOT EXISTS (SELECT 1 FROM dbo.fulfillment_order_lines fol
                     JOIN dbo.inventory_levels il ON il.variant_id = fol.variant_id
                                                 AND il.location_id = fo.assigned_location_id
                     WHERE fol.fulfillment_order_id = fo.id AND il.available < 0);
  IF @own = 1 COMMIT;
END
GO

-- CONTEO: ajusta on_hand por la diferencia contado - esperado
CREATE OR ALTER PROCEDURE dbo.usp_apply_inventory_count
  @count uniqueidentifier, @actor uniqueidentifier = NULL, @n int OUTPUT
AS
BEGIN
  SET NOCOUNT ON; SET XACT_ABORT ON;
  DECLARE @own bit = IIF(@@TRANCOUNT = 0, 1, 0);
  IF @own = 1 BEGIN TRAN;
  DECLARE @tenant uniqueidentifier, @loc uniqueidentifier, @status nvarchar(12), @msg nvarchar(400);
  SELECT @tenant = tenant_id, @loc = location_id, @status = status
    FROM dbo.inventory_counts WITH (UPDLOCK, ROWLOCK) WHERE id = @count;
  IF @tenant IS NULL THROW 50001, N'Conteo inexistente', 1;
  IF @status <> N'counting'
  BEGIN SET @msg = CONCAT(N'El conteo ya está ', @status); THROW 50002, @msg, 1; END
  DECLARE @ids TABLE (id bigint);
  INSERT INTO dbo.inventory_movements (tenant_id, variant_id, location_id, movement_type, quantity,
                                       reference_type, reference_id, reason, created_by)
  OUTPUT inserted.id INTO @ids
  SELECT @tenant, l.variant_id, @loc, N'count', l.counted - l.expected,
         N'inventory_count', @count, N'Diferencia de conteo', @actor
    FROM dbo.inventory_count_lines l
   WHERE l.count_id = @count AND l.counted IS NOT NULL AND l.counted <> l.expected;
  SELECT @n = COUNT(*) FROM @ids;
  UPDATE dbo.inventory_counts SET status = N'applied', applied_at = SYSDATETIMEOFFSET() WHERE id = @count;
  IF @own = 1 COMMIT;
END
GO

-- DEVOLUCIÓN entre canales: reingresa stock en la sede donde se recibe
-- (dañado -> estado no vendible) y reembolsa según el método elegido.
CREATE OR ALTER PROCEDURE dbo.usp_process_return
  @return uniqueidentifier, @actor uniqueidentifier = NULL, @total decimal(20,4) OUTPUT
AS
BEGIN
  SET NOCOUNT ON; SET XACT_ABORT ON;
  DECLARE @own bit = IIF(@@TRANCOUNT = 0, 1, 0);
  IF @own = 1 BEGIN TRAN;
  DECLARE @tenant uniqueidentifier, @order uniqueidentifier, @rstatus nvarchar(12), @rnumber nvarchar(30),
          @method nvarchar(15), @recv_loc uniqueidentifier, @msg nvarchar(400);
  SELECT @tenant = tenant_id, @order = order_id, @rstatus = status, @rnumber = number,
         @method = refund_method, @recv_loc = received_at_location_id
    FROM dbo.returns WITH (UPDLOCK, ROWLOCK) WHERE id = @return;
  IF @tenant IS NULL THROW 50001, N'Devolución inexistente', 1;
  IF @rstatus <> N'open'
  BEGIN SET @msg = CONCAT(N'La devolución ', @rnumber, N' está ', @rstatus); THROW 50002, @msg, 1; END

  DECLARE @onumber bigint, @customer uniqueidentifier;
  SELECT @onumber = number, @customer = customer_id FROM dbo.orders WITH (UPDLOCK, ROWLOCK) WHERE id = @order;

  SET @total = 0;
  DECLARE @qty decimal(14,3), @reason nvarchar(20), @cond nvarchar(15), @restock bit, @rloc uniqueidentifier,
          @sold decimal(14,3), @line_total decimal(20,4), @var uniqueidentifier, @track bit, @already decimal(14,3);
  DECLARE lines CURSOR LOCAL STATIC FORWARD_ONLY FOR
    SELECT rl.quantity, rl.reason, rl.condition, rl.restock, rl.restock_location_id,
           oi.quantity, oi.line_total, oi.variant_id, COALESCE(p.track_inventory, 0),
           (SELECT COALESCE(SUM(rl2.quantity), 0) FROM dbo.return_lines rl2
              JOIN dbo.returns r2 ON r2.id = rl2.return_id
             WHERE rl2.order_item_id = rl.order_item_id AND r2.status = N'closed')
      FROM dbo.return_lines rl
      JOIN dbo.order_items oi ON oi.id = rl.order_item_id
      LEFT JOIN dbo.product_variants v ON v.id = oi.variant_id
      LEFT JOIN dbo.products p ON p.id = v.product_id
     WHERE rl.return_id = @return;
  OPEN lines;
  FETCH NEXT FROM lines INTO @qty, @reason, @cond, @restock, @rloc, @sold, @line_total, @var, @track, @already;
  WHILE @@FETCH_STATUS = 0
  BEGIN
    IF @qty + @already > @sold
    BEGIN
      CLOSE lines; DEALLOCATE lines;
      SET @msg = CONCAT(N'Se intenta devolver más unidades de las vendidas en el pedido ', @onumber);
      THROW 50003, @msg, 1;
    END
    SET @total = @total + ROUND(CAST(@line_total AS decimal(38,12)) / @sold * @qty, 4);
    IF @restock = 1 AND @track = 1
      INSERT INTO dbo.inventory_movements (tenant_id, variant_id, location_id, movement_type, quantity,
                                           unavailable_reason, unavailable_delta,
                                           reference_type, reference_id, reason, created_by)
      VALUES (@tenant, @var, COALESCE(@rloc, @recv_loc), N'return', @qty,
              CASE WHEN @cond <> N'resellable' THEN @cond END,
              CASE WHEN @cond <> N'resellable' THEN @qty ELSE 0 END,
              N'return', @return, @reason, @actor);
    FETCH NEXT FROM lines INTO @qty, @reason, @cond, @restock, @rloc, @sold, @line_total, @var, @track, @already;
  END
  CLOSE lines; DEALLOCATE lines;

  IF @method IN (N'original', N'cash') AND @total > 0
  BEGIN
    -- Origen: el último pago confirmado del pedido (moneda y tasa de ese pago)
    DECLARE @src_method uniqueidentifier, @src_cur nvarchar(10), @src_amount decimal(20,4),
            @src_order_amount decimal(20,4), @src_rate decimal(20,8), @pm uniqueidentifier, @factor decimal(38,12), @pst nvarchar(20);
    SELECT TOP 1 @src_method = payment_method_id, @src_cur = currency, @src_amount = amount,
                 @src_order_amount = amount_order_currency, @src_rate = exchange_rate
      FROM dbo.payments WHERE order_id = @order AND kind = N'payment' AND status = N'confirmed'
     ORDER BY created_at DESC;
    IF @src_method IS NULL
    BEGIN SET @msg = CONCAT(N'El pedido ', @onumber, N' no tiene pagos que reembolsar'); THROW 50003, @msg, 1; END
    SET @pm = @src_method;
    IF @method = N'cash'
    BEGIN
      SET @pm = NULL;
      SELECT TOP 1 @pm = id FROM dbo.payment_methods
       WHERE tenant_id = @tenant AND method_type = N'cash' AND currency = @src_cur AND is_active = 1;
      IF @pm IS NULL
      BEGIN SET @msg = CONCAT(N'No hay método de efectivo en ', @src_cur); THROW 50003, @msg, 1; END
    END
    SET @factor = CAST(@src_amount AS decimal(38,12)) / @src_order_amount;
    INSERT INTO dbo.payments (tenant_id, order_id, payment_method_id, kind, currency, amount, exchange_rate,
                              amount_ves, amount_order_currency, status, verification_source, verified_by,
                              verified_at, return_id)
    VALUES (@tenant, @order, @pm, N'refund', @src_cur, ROUND(@total * @factor, 4), @src_rate,
            ROUND(@total * @factor * @src_rate, 2), @total, N'confirmed', N'manual', @actor,
            SYSDATETIMEOFFSET(), @return);
    EXEC dbo.usp_refresh_order_payment @order, @pst OUTPUT;
  END
  ELSE IF @method IN (N'store_credit', N'exchange') AND @total > 0
  BEGIN
    IF @customer IS NULL
    BEGIN SET @msg = CONCAT(N'Crédito en tienda requiere un cliente en el pedido ', @onumber); THROW 50003, @msg, 1; END
    INSERT INTO dbo.wallet_transactions (tenant_id, customer_id, amount, kind, order_id, description, created_by)
    VALUES (@tenant, @customer, @total, N'refund', @order,
            CONCAT(CASE WHEN @method = N'exchange' THEN N'Crédito por cambio ' ELSE N'Devolución ' END, @rnumber), @actor);
  END
  ELSE IF @method = N'gift_card'
    THROW 50003, N'Reembolso a tarjeta de regalo: emitir la tarjeta desde la app (el código no se genera en la base)', 1;

  UPDATE dbo.returns SET status = N'closed', closed_at = SYSDATETIMEOFFSET(), refund_amount = @total WHERE id = @return;
  IF @own = 1 COMMIT;
END
GO

-- Confirma atómicamente una intención con un crédito del banco y crea el pago.
-- Un crédito solo puede usarse una vez (bloqueo + UNIQUE en payments.bank_transaction_id).
CREATE OR ALTER PROCEDURE dbo.usp_confirm_payment_intent
  @intent uniqueidentifier, @tx uniqueidentifier, @actor uniqueidentifier = NULL, @payment_id uniqueidentifier OUTPUT
AS
BEGIN
  SET NOCOUNT ON; SET XACT_ABORT ON;
  DECLARE @own bit = IIF(@@TRANCOUNT = 0, 1, 0);
  IF @own = 1 BEGIN TRAN;
  DECLARE @msg nvarchar(400);
  DECLARE @i_tenant uniqueidentifier, @i_order uniqueidentifier, @i_method uniqueidentifier, @i_status nvarchar(20),
          @i_currency nvarchar(10), @i_expected decimal(20,4), @i_order_amount decimal(20,4),
          @i_rate decimal(20,8), @i_tol decimal(20,4);
  DECLARE @t_tenant uniqueidentifier, @t_status nvarchar(12), @t_provider_id nvarchar(100), @t_currency nvarchar(10),
          @t_dir char(1), @t_amount decimal(20,2), @t_ref nvarchar(30), @t_bank char(4), @t_phone nvarchar(20),
          @t_doc nvarchar(20);

  SELECT @i_tenant = tenant_id, @i_order = order_id, @i_method = payment_method_id, @i_status = status,
         @i_currency = currency, @i_expected = expected_amount, @i_order_amount = amount_order_currency,
         @i_rate = exchange_rate, @i_tol = tolerance
    FROM dbo.payment_intents WITH (UPDLOCK, ROWLOCK) WHERE id = @intent;
  SELECT @t_tenant = tenant_id, @t_status = match_status, @t_provider_id = provider_tx_id, @t_currency = currency,
         @t_dir = direction, @t_amount = amount, @t_ref = reference, @t_bank = payer_bank_code,
         @t_phone = payer_phone, @t_doc = payer_document
    FROM dbo.bank_transactions WITH (UPDLOCK, ROWLOCK) WHERE id = @tx;
  IF @i_tenant IS NULL OR @t_tenant IS NULL THROW 50001, N'Intención o movimiento inexistente', 1;
  IF @t_status NOT IN (N'unmatched', N'ambiguous')
  BEGIN SET @msg = CONCAT(N'El movimiento ', @t_provider_id, N' ya fue usado (', @t_status, N')'); THROW 50010, @msg, 1; END
  IF @i_status NOT IN (N'awaiting_payment', N'verifying', N'needs_review')
  BEGIN SET @msg = CONCAT(N'La intención está en estado ', @i_status); THROW 50002, @msg, 1; END
  IF @t_tenant <> @i_tenant OR @t_currency <> @i_currency OR @t_dir <> 'C'
    THROW 50003, N'El movimiento no corresponde a esta intención', 1;

  DECLARE @o_customer uniqueidentifier, @o_currency nvarchar(10);
  SELECT @o_customer = customer_id, @o_currency = currency FROM dbo.orders WHERE id = @i_order;
  DECLARE @igtf_applies bit;
  SELECT @igtf_applies = igtf_applies FROM dbo.payment_methods WHERE id = @i_method;
  DECLARE @special bit, @igtf_rate decimal(6,3);
  SELECT @special = is_special_taxpayer, @igtf_rate = igtf_rate FROM dbo.tenant_settings WHERE tenant_id = @i_tenant;

  DECLARE @covered decimal(20,4) = ROUND(@i_order_amount * @t_amount / @i_expected, 4);
  DECLARE @excess decimal(20,4) = CASE WHEN @covered - @i_order_amount > 0 THEN @covered - @i_order_amount ELSE 0 END;
  DECLARE @igtf decimal(20,4) = 0;
  IF @igtf_applies = 1 AND @special = 1 AND @i_currency <> N'VES'
    SET @igtf = ROUND(@t_amount * @igtf_rate / 100, 4);

  SET @payment_id = NEWID();
  INSERT INTO dbo.payments (id, tenant_id, order_id, payment_method_id, payment_intent_id, bank_transaction_id,
                            currency, amount, exchange_rate, amount_ves, amount_order_currency,
                            igtf_rate, igtf_amount, igtf_amount_ves,
                            change_amount, change_currency, change_to_wallet,
                            reference, payer_bank_code, payer_phone, payer_document,
                            status, verification_source, verified_by, verified_at)
  VALUES (@payment_id, @i_tenant, @i_order, @i_method, @intent, @tx,
          @t_currency, @t_amount, @i_rate, ROUND(@t_amount * @i_rate, 2), @covered,
          CASE WHEN @igtf > 0 THEN @igtf_rate ELSE 0 END, @igtf, ROUND(@igtf * @i_rate, 2),
          @excess, CASE WHEN @excess > 0 THEN @o_currency END,
          CASE WHEN @excess > 0 AND @o_customer IS NOT NULL THEN 1 ELSE 0 END,
          @t_ref, @t_bank, @t_phone, @t_doc,
          N'confirmed', CASE WHEN @actor IS NULL THEN N'bank_api' ELSE N'manual' END, @actor, SYSDATETIMEOFFSET());

  UPDATE dbo.bank_transactions SET match_status = N'matched', matched_payment_id = @payment_id WHERE id = @tx;

  UPDATE dbo.payment_intents
     SET status = CASE WHEN @t_amount >= @i_expected - @i_tol THEN N'succeeded' ELSE N'underpaid' END,
         succeeded_at = SYSDATETIMEOFFSET(),
         failure_reason = CASE WHEN @excess > 0 AND @o_customer IS NULL
                               THEN N'Sobrepago sin cliente asociado: devolver' END
   WHERE id = @intent;

  -- Sobrepago -> saldo a favor del cliente (en vez de devolver centavos)
  IF @excess > 0 AND @o_customer IS NOT NULL
    INSERT INTO dbo.wallet_transactions (tenant_id, customer_id, amount, kind, order_id, payment_id, description)
    VALUES (@i_tenant, @o_customer, @excess, N'change', @i_order, @payment_id, N'Excedente de pago verificado por banco');

  DECLARE @pst nvarchar(20);
  EXEC dbo.usp_refresh_order_payment @i_order, @pst OUTPUT;
  IF @own = 1 COMMIT;
END
GO

-- Decide solo: confirma si hay un ganador claro, si no deja el crédito en revisión.
-- Lo llama el worker tras guardar cada crédito (webhook, consulta o estado de cuenta).
CREATE OR ALTER PROCEDURE dbo.usp_auto_match_bank_tx
  @tx uniqueidentifier, @min_score int = 60, @margin int = 20, @result nvarchar(12) OUTPUT
AS
BEGIN
  SET NOCOUNT ON; SET XACT_ABORT ON;
  DECLARE @own bit = IIF(@@TRANCOUNT = 0, 1, 0);
  IF @own = 1 BEGIN TRAN;
  DECLARE @c1_intent uniqueidentifier, @c1_score int, @c2_intent uniqueidentifier, @c2_score int;
  SELECT @c1_intent = intent_id, @c1_score = score
    FROM dbo.fn_bank_tx_candidates(@tx) ORDER BY score DESC, created_at OFFSET 0 ROWS FETCH NEXT 1 ROWS ONLY;
  SELECT @c2_intent = intent_id, @c2_score = score
    FROM dbo.fn_bank_tx_candidates(@tx) ORDER BY score DESC, created_at OFFSET 1 ROWS FETCH NEXT 1 ROWS ONLY;

  IF @c1_intent IS NULL
    SET @result = N'unmatched';                          -- queda en v_bank_unmatched_credits
  ELSE IF @c1_score >= @min_score AND (@c2_intent IS NULL OR @c1_score - @c2_score >= @margin)
  BEGIN
    DECLARE @pay uniqueidentifier;
    EXEC dbo.usp_confirm_payment_intent @c1_intent, @tx, NULL, @pay OUTPUT;
    SET @result = N'matched';
  END
  ELSE
  BEGIN
    UPDATE dbo.bank_transactions SET match_status = N'ambiguous' WHERE id = @tx;
    UPDATE dbo.payment_intents SET status = N'needs_review'
     WHERE id IN (SELECT intent_id FROM dbo.fn_bank_tx_candidates(@tx) WHERE score >= @min_score - @margin);
    SET @result = N'ambiguous';
  END
  IF @own = 1 COMMIT;
END
GO

-- Job periódico: vence intenciones sin pago y libera el stock reservado.
-- @n = cuántas reservas liberó.
CREATE OR ALTER PROCEDURE dbo.usp_expire_payment_intents
  @grace_seconds int = 0, @n int OUTPUT
AS
BEGIN
  SET NOCOUNT ON; SET XACT_ABORT ON;
  DECLARE @own bit = IIF(@@TRANCOUNT = 0, 1, 0);
  IF @own = 1 BEGIN TRAN;
  DECLARE @now datetimeoffset(3) = SYSDATETIMEOFFSET();
  UPDATE dbo.payment_intents SET status = N'expired'
   WHERE status IN (N'awaiting_payment', N'verifying') AND DATEADD(second, @grace_seconds, expires_at) < @now;

  -- Apartados provisionales vencidos de pedidos que siguen sin pagar
  DECLARE @rel TABLE (order_id uniqueidentifier);
  UPDATE c SET status = N'expired'
  OUTPUT inserted.order_id INTO @rel (order_id)
  FROM dbo.inventory_commitments c
  WHERE c.status = N'active' AND DATEADD(second, @grace_seconds, c.expires_at) < @now
    AND NOT EXISTS (SELECT 1 FROM dbo.payment_intents i WHERE i.order_id = c.order_id
                    AND i.status IN (N'awaiting_payment', N'verifying', N'needs_review'))
    AND (SELECT payment_status FROM dbo.orders WHERE id = c.order_id) IN (N'unpaid', N'partial');
  SELECT @n = COUNT(*) FROM @rel;

  UPDATE dbo.fulfillment_orders SET status = N'on_hold', hold_reason = N'payment_expired'
   WHERE order_id IN (SELECT order_id FROM @rel) AND status NOT IN (N'fulfilled', N'cancelled');
  IF @own = 1 COMMIT;
END
GO

-- Alta de un comercio: canales, reglas de enrutamiento y configuración por defecto.
-- Idempotente: se puede llamar de nuevo sin duplicar.
CREATE OR ALTER PROCEDURE dbo.usp_bootstrap_tenant @tenant uniqueidentifier
AS
BEGIN
  SET NOCOUNT ON; SET XACT_ABORT ON;
  DECLARE @own bit = IIF(@@TRANCOUNT = 0, 1, 0);
  IF @own = 1 BEGIN TRAN;
  IF NOT EXISTS (SELECT 1 FROM dbo.tenant_settings WHERE tenant_id = @tenant)
    INSERT INTO dbo.tenant_settings (tenant_id) VALUES (@tenant);
  IF NOT EXISTS (SELECT 1 FROM dbo.fiscal_settings WHERE tenant_id = @tenant)
    INSERT INTO dbo.fiscal_settings (tenant_id) VALUES (@tenant);
  IF NOT EXISTS (SELECT 1 FROM dbo.storefront_settings WHERE tenant_id = @tenant)
    INSERT INTO dbo.storefront_settings (tenant_id) VALUES (@tenant);

  INSERT INTO dbo.sales_channels (tenant_id, code, name)
  SELECT @tenant, v.code, v.name
    FROM (VALUES (N'online_store', N'Tienda online'), (N'pos', N'Punto de venta'),
                 (N'whatsapp', N'WhatsApp'), (N'b2b', N'Mayoristas (B2B)')) v(code, name)
   WHERE NOT EXISTS (SELECT 1 FROM dbo.sales_channels s WHERE s.tenant_id = @tenant AND s.code = v.code);

  INSERT INTO dbo.order_routing_rules (tenant_id, priority, [rule])
  SELECT @tenant, v.priority, v.[rule]
    FROM (VALUES (1, N'minimize_splits'), (2, N'closest_location'), (3, N'location_priority')) v(priority, [rule])
   WHERE NOT EXISTS (SELECT 1 FROM dbo.order_routing_rules r WHERE r.tenant_id = @tenant AND r.priority = v.priority);
  IF @own = 1 COMMIT;
END
GO
