-- Roles de base de datos para la aplicación (equivale a app_rw de PostgreSQL).
--   app_tenant   : sesiones de un comercio. NO es db_owner => las políticas RLS le aplican; la API fija
--                  EXEC sp_set_session_context N'tenant_id', '<uuid>' al tomar la conexión.
--   app_platform : tareas de plataforma (registro, resolución de dominio, crons, superadmin). Miembro de
--                  rls_bypass => ve todos los comercios. Usar solo en código de servidor de confianza.
-- Uso: sqlcmd -d COMMERCE_POS -v APP_LOGIN=commerce_app PLATFORM_LOGIN=commerce_platform -i 07_app_roles.sql
IF DATABASE_PRINCIPAL_ID('app_tenant') IS NULL CREATE ROLE app_tenant;
IF DATABASE_PRINCIPAL_ID('app_platform') IS NULL CREATE ROLE app_platform;
GRANT SELECT, INSERT, UPDATE, DELETE, EXECUTE ON SCHEMA::dbo TO app_tenant;
GRANT SELECT ON SCHEMA::rls TO app_tenant;
GRANT SELECT, INSERT, UPDATE, DELETE, EXECUTE ON SCHEMA::dbo TO app_platform;
GRANT SELECT ON SCHEMA::rls TO app_platform;
ALTER ROLE rls_bypass ADD MEMBER app_platform;
GO
IF USER_ID('$(APP_LOGIN)') IS NULL CREATE USER [$(APP_LOGIN)] FOR LOGIN [$(APP_LOGIN)];
ALTER ROLE app_tenant ADD MEMBER [$(APP_LOGIN)];
IF USER_ID('$(PLATFORM_LOGIN)') IS NULL CREATE USER [$(PLATFORM_LOGIN)] FOR LOGIN [$(PLATFORM_LOGIN)];
ALTER ROLE app_platform ADD MEMBER [$(PLATFORM_LOGIN)];
GO
