-- Resumen. Falla (código de salida != 0 con sqlcmd -b) si alguna aserción falló.
SET NOCOUNT ON;
DECLARE @total int, @fail int;
SELECT @total = COUNT(*), @fail = SUM(CASE WHEN ok = 0 THEN 1 ELSE 0 END) FROM tst.results;
PRINT CONCAT(N'== ', @total, N' aserciones, ', COALESCE(@fail, 0), N' fallidas');
IF COALESCE(@fail, 0) > 0
BEGIN
  SELECT suite, name, detail FROM tst.results WHERE ok = 0;
  RAISERROR(N'Pruebas fallidas: %d', 16, 1, @fail);
END
GO
