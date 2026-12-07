-- Crea la BD de la plataforma de comercio unificado (SQL Server 2019+).
-- Uso:  sqlcmd -S localhost -U sa -P ... -v DB_NAME=COMMERCE_POS -i 00_create_database.sql
-- Collation case-insensitive (reemplaza a citext) y con soporte de caracteres suplementarios.
IF DB_ID(N'$(DB_NAME)') IS NULL
BEGIN
  CREATE DATABASE [$(DB_NAME)] COLLATE Latin1_General_100_CI_AS_SC;
END
GO
ALTER DATABASE [$(DB_NAME)] SET RECURSIVE_TRIGGERS OFF;
ALTER DATABASE [$(DB_NAME)] SET ALLOW_SNAPSHOT_ISOLATION ON;
ALTER DATABASE [$(DB_NAME)] SET READ_COMMITTED_SNAPSHOT ON WITH ROLLBACK IMMEDIATE;
GO
