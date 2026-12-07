@echo off
REM Levanta el comercio unificado en desarrollo: API (3000), panel (5180) y tienda (3100).
REM Requisitos: ./database/apply.ps1 -Rebuild -AppLogins y `npm install` en backend, admin-web y storefront.
npx concurrently -n api,panel,tienda "cd backend && npm run dev" "cd admin-web && npm run dev" "cd storefront && npm run dev"
