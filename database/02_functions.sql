-- =====================================================================
--  FUNCIONES (T-SQL). Equivalen a fn_exchange_rate, fn_digits y
--  fn_bank_tx_candidates del esquema PostgreSQL.
-- =====================================================================
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

-- Tasa vigente para un comercio en un instante (custom si así lo configuró, si no BCV).
-- Bs por 1 unidad de @currency. VES = 1.
CREATE OR ALTER FUNCTION dbo.fn_exchange_rate(
  @tenant   uniqueidentifier,
  @currency nvarchar(10),
  @at       datetimeoffset(3)
) RETURNS decimal(20,8)
AS
BEGIN
  IF @currency = N'VES' RETURN 1;
  DECLARE @src nvarchar(20) =
    COALESCE((SELECT rate_source FROM dbo.tenant_settings WHERE tenant_id = @tenant), N'BCV');
  RETURN (
    SELECT TOP 1 er.rate
    FROM dbo.exchange_rates er
    WHERE er.base_currency = @currency
      AND er.quote_currency = N'VES'
      AND er.effective_from <= COALESCE(@at, SYSDATETIMEOFFSET())
      AND ((@src = N'custom' AND er.source = N'custom' AND er.tenant_id = @tenant)
        OR (@src = N'BCV'    AND er.source = N'BCV'    AND er.tenant_id IS NULL))
    ORDER BY er.effective_from DESC);
END
GO

-- Solo dígitos (referencias bancarias, teléfonos, cédulas). NULL si queda vacío.
CREATE OR ALTER FUNCTION dbo.fn_digits(@t nvarchar(200)) RETURNS nvarchar(200)
WITH SCHEMABINDING
AS
BEGIN
  IF @t IS NULL RETURN NULL;
  DECLARE @p int = PATINDEX(N'%[^0-9]%', @t);
  WHILE @p > 0
  BEGIN
    SET @t = STUFF(@t, @p, 1, N'');
    SET @p = PATINDEX(N'%[^0-9]%', @t);
  END
  RETURN NULLIF(@t, N'');
END
GO

-- Candidatos para un crédito bancario, con puntaje y motivos.
-- Regla de uso: confirmar solo si hay UN candidato con score >= 60 y el segundo
-- queda al menos 20 puntos abajo; si no -> 'ambiguous' y revisión (usp_auto_match_bank_tx).
CREATE OR ALTER FUNCTION dbo.fn_bank_tx_candidates(@tx uniqueidentifier)
RETURNS TABLE
AS
RETURN
  SELECT i.id AS intent_id, i.order_id, s.score, s.reasons, i.created_at
  FROM dbo.bank_transactions tx
  JOIN dbo.payment_intents i
    ON i.tenant_id = tx.tenant_id
   AND i.currency  = tx.currency
   AND i.status IN (N'awaiting_payment', N'verifying', N'needs_review')
   AND (i.bank_connection_id = tx.bank_connection_id OR i.bank_connection_id IS NULL)
   AND tx.booked_at >= DATEADD(minute, -10, i.created_at)
  CROSS APPLY (
    SELECT
      CASE WHEN ABS(tx.amount - i.expected_amount) <= i.tolerance THEN 50
           WHEN tx.amount > i.expected_amount THEN 25
           ELSE 10 END
      + CASE WHEN LEN(dbo.fn_digits(i.declared_reference)) >= 4
              AND dbo.fn_digits(tx.reference) LIKE N'%' + dbo.fn_digits(i.declared_reference) THEN 40 ELSE 0 END
      + CASE WHEN RIGHT(dbo.fn_digits(i.payer_phone), 10) = RIGHT(dbo.fn_digits(tx.payer_phone), 10) THEN 20 ELSE 0 END
      + CASE WHEN dbo.fn_digits(i.payer_document) = dbo.fn_digits(tx.payer_document) THEN 20 ELSE 0 END
      + CASE WHEN i.payer_bank_code = tx.payer_bank_code THEN 5 ELSE 0 END
      - CASE WHEN tx.booked_at > i.expires_at THEN 15 ELSE 0 END AS score,
      CONCAT_WS(N', ',
        CASE WHEN ABS(tx.amount - i.expected_amount) <= i.tolerance THEN N'monto exacto'
             WHEN tx.amount > i.expected_amount THEN N'sobrepago' ELSE N'monto menor' END,
        CASE WHEN LEN(dbo.fn_digits(i.declared_reference)) >= 4
              AND dbo.fn_digits(tx.reference) LIKE N'%' + dbo.fn_digits(i.declared_reference) THEN N'referencia' END,
        CASE WHEN RIGHT(dbo.fn_digits(i.payer_phone), 10) = RIGHT(dbo.fn_digits(tx.payer_phone), 10) THEN N'teléfono' END,
        CASE WHEN dbo.fn_digits(i.payer_document) = dbo.fn_digits(tx.payer_document) THEN N'cédula/RIF' END,
        CASE WHEN tx.booked_at > i.expires_at THEN N'pagado después de vencer' END) AS reasons
  ) s
  WHERE tx.id = @tx AND tx.direction = 'C';
GO
