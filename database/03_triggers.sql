-- =====================================================================
--  TRIGGERS DE NEGOCIO (T-SQL). Cada uno es set-based (maneja N filas).
--  T-SQL no tiene BEFORE: el correlativo de pedidos y updated_at se
--  estampan en el trigger AFTER. RECURSIVE_TRIGGERS debe estar OFF.
-- =====================================================================
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

-- Kardex -> saldo: cada movimiento actualiza inventory_levels (y lote si aplica)
CREATE OR ALTER TRIGGER dbo.trg_inventory_movement ON dbo.inventory_movements AFTER INSERT AS
BEGIN
  SET NOCOUNT ON;
  DECLARE @agg TABLE (tenant_id uniqueidentifier, variant_id uniqueidentifier, location_id uniqueidentifier,
                      on_hand decimal(14,3), damaged decimal(14,3), qc decimal(14,3),
                      PRIMARY KEY (variant_id, location_id));
  INSERT INTO @agg
  SELECT tenant_id, variant_id, location_id, SUM(quantity),
         SUM(CASE WHEN unavailable_reason = N'damaged' THEN unavailable_delta ELSE 0 END),
         SUM(CASE WHEN unavailable_reason = N'quality_control' THEN unavailable_delta ELSE 0 END)
  FROM inserted GROUP BY tenant_id, variant_id, location_id;

  UPDATE t SET on_hand = t.on_hand + a.on_hand,
               damaged = t.damaged + a.damaged,
               quality_control = t.quality_control + a.qc
  FROM dbo.inventory_levels t WITH (UPDLOCK, HOLDLOCK)
  JOIN @agg a ON a.variant_id = t.variant_id AND a.location_id = t.location_id;

  INSERT INTO dbo.inventory_levels (tenant_id, variant_id, location_id, on_hand, damaged, quality_control)
  SELECT a.tenant_id, a.variant_id, a.location_id, a.on_hand, a.damaged, a.qc
  FROM @agg a
  WHERE NOT EXISTS (SELECT 1 FROM dbo.inventory_levels t WITH (UPDLOCK, HOLDLOCK)
                    WHERE t.variant_id = a.variant_id AND t.location_id = a.location_id);

  UPDATE l SET quantity = l.quantity + x.q
  FROM dbo.inventory_lots l
  JOIN (SELECT lot_id, SUM(quantity) AS q FROM inserted WHERE lot_id IS NOT NULL GROUP BY lot_id) x
    ON x.lot_id = l.id;
END
GO

-- Compromisos -> inventory_levels.committed
CREATE OR ALTER TRIGGER dbo.trg_commitment_sync ON dbo.inventory_commitments AFTER INSERT, UPDATE AS
BEGIN
  SET NOCOUNT ON;
  IF EXISTS (SELECT 1 FROM deleted) AND NOT UPDATE(status) RETURN;
  DECLARE @agg TABLE (tenant_id uniqueidentifier, variant_id uniqueidentifier, location_id uniqueidentifier,
                      delta decimal(14,3), PRIMARY KEY (variant_id, location_id));
  INSERT INTO @agg
  SELECT i.tenant_id, i.variant_id, i.location_id,
         SUM(CASE WHEN d.id IS NULL AND i.status = N'active' THEN i.quantity
                  WHEN d.id IS NOT NULL AND d.status = N'active' AND i.status <> N'active' THEN -d.quantity
                  WHEN d.id IS NOT NULL AND d.status <> N'active' AND i.status = N'active' THEN i.quantity
                  ELSE 0 END)
  FROM inserted i LEFT JOIN deleted d ON d.id = i.id
  GROUP BY i.tenant_id, i.variant_id, i.location_id
  HAVING SUM(CASE WHEN d.id IS NULL AND i.status = N'active' THEN i.quantity
                  WHEN d.id IS NOT NULL AND d.status = N'active' AND i.status <> N'active' THEN -d.quantity
                  WHEN d.id IS NOT NULL AND d.status <> N'active' AND i.status = N'active' THEN i.quantity
                  ELSE 0 END) <> 0;

  UPDATE t SET committed = t.committed + a.delta
  FROM dbo.inventory_levels t WITH (UPDLOCK, HOLDLOCK)
  JOIN @agg a ON a.variant_id = t.variant_id AND a.location_id = t.location_id;

  INSERT INTO dbo.inventory_levels (tenant_id, variant_id, location_id, committed)
  SELECT a.tenant_id, a.variant_id, a.location_id, a.delta
  FROM @agg a
  WHERE NOT EXISTS (SELECT 1 FROM dbo.inventory_levels t WITH (UPDLOCK, HOLDLOCK)
                    WHERE t.variant_id = a.variant_id AND t.location_id = a.location_id);
END
GO

-- Saldo de tarjetas de regalo desde su ledger
CREATE OR ALTER TRIGGER dbo.trg_gift_card_balance ON dbo.gift_card_transactions AFTER INSERT AS
BEGIN
  SET NOCOUNT ON;
  UPDATE g SET balance = g.balance + x.amount
  FROM dbo.gift_cards g
  JOIN (SELECT gift_card_id, SUM(amount) AS amount FROM inserted GROUP BY gift_card_id) x ON x.gift_card_id = g.id;
END
GO

-- Ledger de monedero -> saldo cacheado en customers
CREATE OR ALTER TRIGGER dbo.trg_wallet_balance ON dbo.wallet_transactions AFTER INSERT AS
BEGIN
  SET NOCOUNT ON;
  UPDATE c SET wallet_balance = c.wallet_balance + x.amount
  FROM dbo.customers c
  JOIN (SELECT customer_id, SUM(amount) AS amount FROM inserted GROUP BY customer_id) x ON x.customer_id = c.id;
END
GO

-- Pedidos: (1) correlativo por comercio si la app no lo envía (number = 0),
-- (2) updated_at, (3) evento en el outbox. Una sola pasada, sin recursión.
CREATE OR ALTER TRIGGER dbo.trg_orders_after ON dbo.orders AFTER INSERT, UPDATE AS
BEGIN
  SET NOCOUNT ON;

  -- (1) correlativos sin hueco (bloquea la fila de la serie)
  IF EXISTS (SELECT 1 FROM inserted WHERE number = 0)
  BEGIN
    DECLARE @need TABLE (tenant_id uniqueidentifier PRIMARY KEY, cnt int);
    INSERT INTO @need SELECT tenant_id, COUNT(*) FROM inserted WHERE number = 0 GROUP BY tenant_id;

    INSERT INTO dbo.document_sequences (tenant_id, document_type, series)
    SELECT n.tenant_id, N'order', N'A' FROM @need n
    WHERE NOT EXISTS (SELECT 1 FROM dbo.document_sequences ds WITH (UPDLOCK, HOLDLOCK)
                      WHERE ds.tenant_id = n.tenant_id AND ds.document_type = N'order' AND ds.series = N'A');

    DECLARE @alloc TABLE (tenant_id uniqueidentifier PRIMARY KEY, first_no bigint);
    UPDATE ds SET next_number = ds.next_number + n.cnt
    OUTPUT inserted.tenant_id, deleted.next_number INTO @alloc (tenant_id, first_no)
    FROM dbo.document_sequences ds
    JOIN @need n ON n.tenant_id = ds.tenant_id
    WHERE ds.document_type = N'order' AND ds.series = N'A';

    UPDATE o SET number = a.first_no + z.rn - 1
    FROM dbo.orders o
    JOIN (SELECT i.id, i.tenant_id,
                 ROW_NUMBER() OVER (PARTITION BY i.tenant_id ORDER BY i.placed_at, i.id) AS rn
          FROM inserted i WHERE i.number = 0) z ON z.id = o.id
    JOIN @alloc a ON a.tenant_id = z.tenant_id;
  END

  -- (2) updated_at
  IF EXISTS (SELECT 1 FROM deleted)
    UPDATE o SET updated_at = SYSDATETIMEOFFSET()
    FROM dbo.orders o JOIN inserted i ON i.id = o.id;

  -- (3) eventos
  INSERT INTO dbo.event_outbox (tenant_id, topic, entity_id, payload)
  SELECT o.tenant_id,
         CASE WHEN d.id IS NULL THEN N'orders/create'
              WHEN o.status = N'cancelled' AND d.status <> N'cancelled' THEN N'orders/cancelled'
              WHEN o.payment_status = N'paid' AND d.payment_status <> N'paid' THEN N'orders/paid'
              WHEN o.fulfillment_status <> d.fulfillment_status THEN N'orders/fulfillment_updated'
              ELSE N'orders/updated' END,
         o.id,
         (SELECT o.id AS id, o.number AS number, o.channel AS channel, o.status AS status,
                 o.payment_status AS payment_status, o.fulfillment_status AS fulfillment_status,
                 o.total AS total, o.currency AS currency
          FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
  FROM inserted i
  JOIN dbo.orders o ON o.id = i.id
  LEFT JOIN deleted d ON d.id = i.id;
END
GO

-- Saldos de inventario: updated_at + evento inventory_levels/update
CREATE OR ALTER TRIGGER dbo.trg_levels_after ON dbo.inventory_levels AFTER INSERT, UPDATE AS
BEGIN
  SET NOCOUNT ON;
  IF EXISTS (SELECT 1 FROM deleted)
    UPDATE l SET updated_at = SYSDATETIMEOFFSET()
    FROM dbo.inventory_levels l JOIN inserted i ON i.id = l.id;

  INSERT INTO dbo.event_outbox (tenant_id, topic, entity_id, payload)
  SELECT i.tenant_id, N'inventory_levels/update', i.id,
         (SELECT i.variant_id AS variant_id, i.location_id AS location_id, i.on_hand AS on_hand,
                 i.available AS available, i.committed AS committed
          FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
  FROM inserted i LEFT JOIN deleted d ON d.id = i.id
  WHERE d.id IS NULL OR i.available <> d.available OR i.on_hand <> d.on_hand;
END
GO

CREATE OR ALTER TRIGGER dbo.trg_fulfillments_event ON dbo.fulfillments AFTER INSERT AS
BEGIN
  SET NOCOUNT ON;
  INSERT INTO dbo.event_outbox (tenant_id, topic, entity_id, payload)
  SELECT i.tenant_id, N'fulfillments/create', i.id,
         (SELECT i.id AS id, i.fulfillment_order_id AS fulfillment_order_id,
                 i.location_id AS location_id, i.tracking_number AS tracking_number
          FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
  FROM inserted i;
END
GO

CREATE OR ALTER TRIGGER dbo.trg_returns_event ON dbo.returns AFTER INSERT, UPDATE AS
BEGIN
  SET NOCOUNT ON;
  IF EXISTS (SELECT 1 FROM deleted) AND NOT UPDATE(status) RETURN;
  INSERT INTO dbo.event_outbox (tenant_id, topic, entity_id, payload)
  SELECT i.tenant_id, CASE WHEN d.id IS NULL THEN N'returns/insert' ELSE N'returns/update' END, i.id,
         (SELECT i.id AS id, i.order_id AS order_id, i.status AS status, i.refund_amount AS refund_amount
          FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
  FROM inserted i LEFT JOIN deleted d ON d.id = i.id;
END
GO
