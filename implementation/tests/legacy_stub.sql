-- SOLO PARA PRUEBAS: réplica en PostgreSQL del esquema MSSQL del catálogo
-- (schema "legacy") con datos ficticios que cubren casos borde.
-- En producción, "legacy" se llena con pgloader o exportando CSV desde SQL Server.
DROP SCHEMA IF EXISTS legacy CASCADE;
CREATE SCHEMA legacy;
SET search_path = legacy;

CREATE TABLE billing_types (billing_type_unique varchar(100) PRIMARY KEY, name varchar(100), n_months int, amount_per_month numeric(10,2));
CREATE TABLE currencies (id int PRIMARY KEY, code varchar(10) NOT NULL, name varchar(100), description varchar(255));
CREATE TABLE rates (id int PRIMARY KEY, datetime timestamp, amount numeric(18,6), currency_id int);
CREATE TABLE images (id int PRIMARY KEY, user_id int, handle varchar(100), kind varchar(20) NOT NULL DEFAULT 'image');
CREATE TABLE users (
  id int PRIMARY KEY, username varchar(255), email varchar(255), company_slug varchar(255),
  password_hash varchar(500) NOT NULL, restaurant_name varchar(255) NOT NULL, restaurant_slogan varchar(255),
  restaurant_header varchar(255), restaurant_address varchar(255), restaurant_logo_id int, restaurant_banner_id int,
  theme_color varchar(50), background_color varchar(50), layout_model varchar(100),
  start_billing_date timestamp, end_billing_date timestamp, billing_type_unique varchar(100), creation_date timestamp,
  restaurant_heading_content text, active boolean, configured boolean, admin boolean, free_trial_active boolean,
  tour_completed boolean, is_demo boolean, logo_rounded boolean, portfolio_mode boolean NOT NULL DEFAULT false,
  whatsapp_button boolean NOT NULL DEFAULT true, facebook_url varchar(500), instagram_url varchar(500), tiktok_url varchar(500),
  image_aspect_ratio varchar(10), tables_enabled boolean NOT NULL DEFAULT false, print_only_in_progress boolean NOT NULL DEFAULT true,
  ticket_show_prices boolean NOT NULL DEFAULT true, hide_bs_prices boolean NOT NULL DEFAULT false, currency varchar(10),
  custom_rate numeric(18,6), currency_symbol varchar(10), heading_background_id int, heading_background_color varchar(50),
  business_type varchar(50), admin_notes text, allow_sales_without_stock boolean, email_verified boolean,
  email_verification_token varchar(255), email_verification_expires timestamp, password_reset_token varchar(255), password_reset_expires timestamp);
CREATE TABLE sub_users (id int PRIMARY KEY, owner_id int NOT NULL, name varchar(100) NOT NULL, username varchar(255) NOT NULL UNIQUE,
  password_hash varchar(500) NOT NULL, permissions text NOT NULL DEFAULT '[]', active boolean NOT NULL DEFAULT true, creation_date timestamp NOT NULL);
CREATE TABLE categories (id int PRIMARY KEY, user_id int NOT NULL, name varchar(255) NOT NULL, icon int, image_id int,
  sort_order int NOT NULL DEFAULT 0, is_featured boolean NOT NULL DEFAULT false, is_visible boolean NOT NULL DEFAULT true);
CREATE TABLE menu_items (id int PRIMARY KEY, user_id int NOT NULL, name varchar(255) NOT NULL, description text, price numeric(10,2) NOT NULL,
  barcode varchar(20), category_id int NOT NULL, image_id int, active boolean, inventariable boolean,
  show_public boolean NOT NULL DEFAULT true, show_private boolean NOT NULL DEFAULT false, show_internal boolean NOT NULL DEFAULT true);
CREATE TABLE menu_items_images (id int PRIMARY KEY, menu_item_id int NOT NULL, image_id int NOT NULL, sort_index int NOT NULL DEFAULT 0);
CREATE TABLE menu_items_categories (id int PRIMARY KEY, menu_item_id int NOT NULL, category_id int NOT NULL, sort_index int NOT NULL DEFAULT 0);
CREATE TABLE extras (id int PRIMARY KEY, name varchar(255) NOT NULL, price numeric(10,2) NOT NULL, menu_item_id int NOT NULL);
CREATE TABLE options (id int PRIMARY KEY, name varchar(100), multiple boolean, options text, menu_item_id int,
  price_mode varchar(20) NOT NULL DEFAULT 'none', max_selectable int);
CREATE TABLE option_values (id int PRIMARY KEY, option_id int NOT NULL, name varchar(150) NOT NULL, price numeric(10,2) NOT NULL DEFAULT 0, sort_index int NOT NULL DEFAULT 0);
CREATE TABLE orders (identifier varchar(2555) PRIMARY KEY, user_id int, items text, client_name varchar(100), client_document varchar(50),
  datetime timestamp, status varchar(100), seller_id int);
CREATE TABLE promotions (id int PRIMARY KEY, percent numeric(10,2), discount_type varchar(20) NOT NULL DEFAULT 'percent', amount numeric(10,2),
  start_date timestamp, end_date timestamp, menu_items varchar(500), user_id int);
CREATE TABLE billing (id int PRIMARY KEY, user_id int, amount numeric(10,2), datetime timestamp, billing_type_unique varchar(100),
  status varchar(100), reference varchar(50), voucher text);
CREATE TABLE deliveries (id int PRIMARY KEY, user_id int, name varchar(100), rate numeric(10,2), branch_id int);
CREATE TABLE payment_methods (id int PRIMARY KEY, user_id int NOT NULL, name varchar(100) NOT NULL);
CREATE TABLE inventory (id int PRIMARY KEY, user_id int NOT NULL, menu_item_id int NOT NULL UNIQUE, qty int NOT NULL DEFAULT 0, min_qty int, updated_at timestamp);
CREATE TABLE inventory_entries (id int PRIMARY KEY, user_id int NOT NULL, supplier varchar(255), description varchar(500),
  invoice_reference varchar(100), total_cost numeric(10,2), datetime timestamp NOT NULL);
CREATE TABLE inventory_entries_line (id int PRIMARY KEY, inventory_entry_id int NOT NULL, menu_item_id int NOT NULL, qty int NOT NULL DEFAULT 0, unit_cost numeric(10,2));
CREATE TABLE inventory_adjustments (id int PRIMARY KEY, user_id int NOT NULL, menu_item_id int NOT NULL, qty_change int NOT NULL DEFAULT 0, reason varchar(255), datetime timestamp NOT NULL);
CREATE TABLE inventory_outputs (id int PRIMARY KEY, user_id int NOT NULL, menu_item_id int NOT NULL, qty int NOT NULL DEFAULT 0, reason varchar(255),
  order_identifier varchar(2555), datetime timestamp NOT NULL);
CREATE TABLE branches (id int PRIMARY KEY, user_id int, name varchar(255), phone_number varchar(50));
CREATE TABLE reports (id int PRIMARY KEY, title varchar(100) NOT NULL, description varchar(500), content text, configuration text,
  visible_to_tenants boolean NOT NULL DEFAULT false, created_user int, last_exec timestamp, last_exec_user_id int);
CREATE TABLE reports_queries (id int PRIMARY KEY, report_id int NOT NULL, identifier varchar(100) NOT NULL, name varchar(255), content text, sort_index int);
CREATE TABLE reports_variables (id int PRIMARY KEY, report_id int NOT NULL, identifier varchar(100) NOT NULL, name varchar(255), type varchar(50),
  query text, multiple boolean, return_field varchar(50), depends_on varchar(100), show_field varchar(50));
CREATE TABLE users_reports (id int PRIMARY KEY, report_id int NOT NULL, user_id int NOT NULL);
CREATE TABLE sub_users_reports (id int PRIMARY KEY, report_id int NOT NULL, sub_user_id int NOT NULL);
CREATE TABLE page_views (id int PRIMARY KEY, app varchar(20) NOT NULL, path varchar(500) NOT NULL, user_id int, referrer varchar(500),
  referrer_host varchar(255), utm_source varchar(255), utm_medium varchar(255), utm_campaign varchar(255), utm_term varchar(255),
  utm_content varchar(255), created_at timestamp NOT NULL);
CREATE TABLE product_views (id int PRIMARY KEY, user_id int NOT NULL, menu_item_id int NOT NULL, created_at timestamp NOT NULL);
CREATE TABLE restaurant_tables (id int PRIMARY KEY, user_id int NOT NULL, name varchar(100) NOT NULL);
CREATE TABLE order_comment_presets (id int PRIMARY KEY, user_id int NOT NULL, text varchar(200) NOT NULL);
CREATE TABLE billing_reminders (id int PRIMARY KEY, user_id int NOT NULL, kind varchar(10) NOT NULL, end_date date NOT NULL, sent_at timestamp NOT NULL DEFAULT now());

-- ---------------- Datos ficticios ----------------
INSERT INTO billing_types VALUES ('mensual','Mensual',1,10),('anual','Anual',12,8);
INSERT INTO currencies VALUES (1,'USD','Dólar',NULL),(2,'EUR','Euro',NULL);
INSERT INTO rates VALUES (0,'2026-10-01 08:00',860.1753,1),(1,'2026-10-19 08:00',881.0664,1),(2,'2026-10-20 08:00',881.8769,1),(3,'2026-10-20 08:00',988.97,2);

INSERT INTO users (id,username,email,company_slug,password_hash,restaurant_name,restaurant_slogan,theme_color,background_color,layout_model,
  start_billing_date,end_billing_date,billing_type_unique,creation_date,active,configured,admin,free_trial_active,tour_completed,is_demo,
  logo_rounded,whatsapp_button,instagram_url,tables_enabled,hide_bs_prices,currency,custom_rate,business_type,allow_sales_without_stock,email_verified)
VALUES
 (1,'arepera','dueno@arepera.test','La-Arepera','$2b$10$hash1','La Arepera Feliz','Las mejores de Caracas','#d35400','#fff','grid',
  '2026-10-01','2026-11-01','mensual','2025-01-10',true,true,false,false,true,false,true,true,'https://instagram.com/arepera',true,false,'USD',NULL,'restaurant',false,true),
 (2,'ferre','ferre@test.ve',NULL,'$2b$10$hash2','Ferretería El Tornillo',NULL,'#2c3e50',NULL,'list',
  '2026-09-01','2026-10-01','anual','2025-05-02',true,true,false,false,false,false,false,true,NULL,false,true,'USD',905.5,'retail',true,false),
 (3,'admin','admin@plataforma.test','admin','$2b$10$hash3','Plataforma Admin',NULL,NULL,NULL,NULL,NULL,NULL,NULL,'2024-01-01',true,true,true,false,true,false,false,false,NULL,false,false,'USD',NULL,NULL,false,true);

INSERT INTO images VALUES (10,1,'u1/logo.png','image'),(11,1,'u1/arepa1.jpg','image'),(12,1,'u1/arepa2.jpg','image'),(20,2,'u2/martillo.jpg','image');
UPDATE users SET restaurant_logo_id = 10 WHERE id = 1;

-- colisión de username: sub_user "arepera" choca con el dueño 1
INSERT INTO sub_users VALUES (100,1,'María Cajera','maria','$2b$10$s1','["pos"]',true,'2025-02-01'),
                             (101,2,'Pedro','arepera','$2b$10$s2','[]',true,'2025-06-01');

INSERT INTO branches VALUES (5,1,'Sede Altamira','0212-555-0000');
INSERT INTO categories VALUES (1,1,'Arepas',NULL,NULL,1,true,true),(2,1,'Bebidas',NULL,NULL,2,false,true),
                              (3,1,'Arepas',NULL,NULL,3,false,false),  -- nombre duplicado -> slug distinto
                              (4,2,'Herramientas Eléctricas',NULL,NULL,1,false,true);
INSERT INTO menu_items VALUES
 (1,1,'Reina Pepiada','Pollo y aguacate',4.50,'7591234567890',1,11,true,true,true,false,true),
 (2,1,'Papelón con limón',NULL,1.50,NULL,2,NULL,true,false,true,false,true),
 (3,1,'Arepa Pabellón','Caraotas, carne, plátano',5.00,'7591234567890',1,NULL,true,true,true,false,true), -- barcode duplicado
 (4,2,'Taladro 1/2"','Percutor 650W',45.00,'123',4,20,true,true,true,true,true);
INSERT INTO menu_items_images VALUES (1,1,12,1);
INSERT INTO menu_items_categories VALUES (1,1,3,0);
INSERT INTO extras VALUES (1,'Queso extra',0.75,1),(2,'Tocineta',1.00,1);
INSERT INTO options VALUES (1,'Tipo de masa',false,NULL,1,'none',1),
                           (2,'Tamaño',false,'[{"name":"Pequeño","price":0},{"name":"Grande","price":1.5}]',2,'add',1),
                           (3,'Hielo',false,'["Con hielo","Sin hielo"]',2,'none',1);
INSERT INTO option_values VALUES (1,1,'Maíz blanco',0,0),(2,1,'Maíz amarillo',0,1);
INSERT INTO payment_methods VALUES (1,1,'Pago Móvil'),(2,1,'Efectivo $'),(3,1,'Zelle'),(4,2,'Punto de venta'),(5,2,'Binance USDT'),(6,2,'Efectivo Bs');
INSERT INTO deliveries VALUES (1,1,'Chacao',2.00,5),(2,1,'Petare',3.50,NULL);
INSERT INTO restaurant_tables VALUES (1,1,'Mesa 1'),(2,1,'Mesa 2');
INSERT INTO order_comment_presets VALUES (1,1,'Sin cebolla'),(2,1,'Para llevar');
INSERT INTO promotions VALUES (1,10,'percent',NULL,'2026-10-01','2026-12-31','1,3',1);

INSERT INTO inventory VALUES (1,1,1,40,5,'2026-10-20'),(2,1,3,10,2,'2026-10-20'),(3,2,4,7,1,'2026-10-20');
INSERT INTO inventory_entries VALUES (1,1,'Distribuidora Harina','Compra semanal','F-0001',60,'2026-10-01 09:00');
INSERT INTO inventory_entries_line VALUES (1,1,1,50,1.20);
INSERT INTO inventory_adjustments VALUES (1,1,1,-2,'Merma','2026-10-05');
INSERT INTO inventory_outputs VALUES (1,1,1,3,'Venta','ORD-1','2026-10-10');

INSERT INTO orders VALUES
 ('ORD-1',1,'[{"id":1,"name":"Reina Pepiada","qty":3,"price":4.5}]','Ana Pérez','V-12345678','2026-10-10 12:00','completado',100),
 ('ORD-2',1,'texto no json','Luis','15.555.555','2026-10-11 13:00','pendiente',NULL),
 ('X-9',2,'[{"menu_item_id":4,"nombre":"Taladro","cantidad":1,"precio":45}]',NULL,NULL,'2026-10-12 10:00','cancelado',NULL);

INSERT INTO billing VALUES (1,1,10,'2026-10-01','mensual','aprobado','REF123',NULL);
INSERT INTO billing_reminders VALUES (1,2,'d3','2026-10-01','2026-09-28');
INSERT INTO reports VALUES (1,'Ventas por día',NULL,NULL,'{"chart":"bar"}',true,3,NULL,NULL);
INSERT INTO reports_queries VALUES (1,1,'q1','Principal','SELECT 1',1);
INSERT INTO reports_variables VALUES (1,1,'desde','Desde','date',NULL,false,NULL,NULL,NULL);
INSERT INTO users_reports VALUES (1,1,1);
INSERT INTO sub_users_reports VALUES (1,1,100);
INSERT INTO page_views VALUES (1,'catalog','/la-arepera',1,NULL,NULL,'instagram',NULL,NULL,NULL,NULL,'2026-10-15');
INSERT INTO product_views VALUES (1,1,1,'2026-10-15');
RESET search_path;
