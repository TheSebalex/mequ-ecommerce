-- Infraestructura de pruebas: esquema tst, aserciones y un usuario de aplicación SIN privilegios
-- (equivale al rol app_rw de PostgreSQL: no es db_owner, por eso las políticas RLS sí le aplican).
SET NOCOUNT ON;
IF SCHEMA_ID('tst') IS NULL EXEC('CREATE SCHEMA tst');
GO
IF OBJECT_ID('tst.results') IS NULL
  CREATE TABLE tst.results (id int IDENTITY PRIMARY KEY, suite nvarchar(40), name nvarchar(200), ok bit, detail nvarchar(500));
GO
CREATE OR ALTER PROCEDURE tst.assert @suite nvarchar(40), @name nvarchar(200), @ok bit, @detail nvarchar(500) = NULL AS
BEGIN
  SET NOCOUNT ON;
  INSERT INTO tst.results (suite, name, ok, detail) VALUES (@suite, @name, COALESCE(@ok, 0), @detail);
  PRINT CONCAT(CASE WHEN COALESCE(@ok, 0) = 1 THEN N'  OK    ' ELSE N'  FALLO ' END, @name,
               CASE WHEN COALESCE(@ok, 0) = 0 AND @detail IS NOT NULL THEN CONCAT(N'  -> ', @detail) ELSE N'' END);
END
GO
-- Compara decimales con tolerancia
CREATE OR ALTER PROCEDURE tst.assert_eq @suite nvarchar(40), @name nvarchar(200), @actual decimal(38,8), @expected decimal(38,8), @tol decimal(38,8) = 0.005 AS
BEGIN
  DECLARE @ok bit = IIF(ABS(@actual - @expected) <= @tol, 1, 0);
  DECLARE @d nvarchar(500) = CONCAT(N'esperado ', @expected, N', actual ', COALESCE(CAST(@actual AS nvarchar(60)), N'NULL'));
  EXEC tst.assert @suite, @name, @ok, @d;
END
GO
CREATE OR ALTER PROCEDURE tst.assert_str @suite nvarchar(40), @name nvarchar(200), @actual nvarchar(200), @expected nvarchar(200) AS
BEGIN
  DECLARE @ok bit = IIF(@actual = @expected, 1, 0);
  DECLARE @d nvarchar(500) = CONCAT(N'esperado ''', @expected, N''', actual ''', COALESCE(@actual, N'NULL'), N'''');
  EXEC tst.assert @suite, @name, @ok, @d;
END
GO
IF DATABASE_PRINCIPAL_ID('app_rw') IS NULL CREATE USER app_rw WITHOUT LOGIN;
GRANT SELECT, INSERT, UPDATE, DELETE, EXECUTE ON SCHEMA::dbo TO app_rw;
GRANT CONTROL ON SCHEMA::tst TO app_rw;
GRANT SELECT ON SCHEMA::rls TO app_rw;
TRUNCATE TABLE tst.results;
GO
