-- 서비스별 DB·계정(docs/data-model.md). 멱등: make platform 마다 postgres-bootstrap Job이 다시 실행해 비밀번호도 맞춘다.
-- psql 변수(:'user_pw' 등)는 Job이 Secret postgres-app-passwords 에서 넣는다.
\set ON_ERROR_STOP on

SELECT 'CREATE ROLE svc_user LOGIN' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'svc_user') \gexec
SELECT 'CREATE ROLE svc_catalog LOGIN' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'svc_catalog') \gexec
SELECT 'CREATE ROLE svc_reservation LOGIN' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'svc_reservation') \gexec
SELECT 'CREATE ROLE svc_reservation_ro LOGIN' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'svc_reservation_ro') \gexec
SELECT 'CREATE ROLE svc_payment LOGIN' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'svc_payment') \gexec
SELECT 'CREATE ROLE svc_notification LOGIN' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'svc_notification') \gexec
SELECT 'CREATE ROLE svc_analytics LOGIN' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'svc_analytics') \gexec

ALTER ROLE svc_user WITH LOGIN PASSWORD :'user_pw';
ALTER ROLE svc_catalog WITH LOGIN PASSWORD :'catalog_pw';
ALTER ROLE svc_reservation WITH LOGIN PASSWORD :'reservation_pw';
ALTER ROLE svc_reservation_ro WITH LOGIN PASSWORD :'reservation_ro_pw';
ALTER ROLE svc_payment WITH LOGIN PASSWORD :'payment_pw';
ALTER ROLE svc_notification WITH LOGIN PASSWORD :'notification_pw';
ALTER ROLE svc_analytics WITH LOGIN PASSWORD :'analytics_pw';

SELECT 'CREATE DATABASE user_db OWNER svc_user' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'user_db') \gexec
SELECT 'CREATE DATABASE catalog_db OWNER svc_catalog' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'catalog_db') \gexec
SELECT 'CREATE DATABASE reservation_db OWNER svc_reservation' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'reservation_db') \gexec
SELECT 'CREATE DATABASE payment_db OWNER svc_payment' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'payment_db') \gexec
SELECT 'CREATE DATABASE notification_db OWNER svc_notification' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'notification_db') \gexec
SELECT 'CREATE DATABASE analytics_db OWNER svc_analytics' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'analytics_db') \gexec

-- DB마다 timezone, 다른 서비스 접속 금지(database-per-service)
ALTER DATABASE user_db SET timezone TO 'Asia/Seoul';
ALTER DATABASE catalog_db SET timezone TO 'Asia/Seoul';
ALTER DATABASE reservation_db SET timezone TO 'Asia/Seoul';
ALTER DATABASE payment_db SET timezone TO 'Asia/Seoul';
ALTER DATABASE notification_db SET timezone TO 'Asia/Seoul';
ALTER DATABASE analytics_db SET timezone TO 'Asia/Seoul';
REVOKE ALL ON DATABASE user_db, catalog_db, reservation_db, payment_db, notification_db, analytics_db FROM PUBLIC;
GRANT CONNECT ON DATABASE reservation_db TO svc_reservation_ro;

-- user_db: 이메일 citext
\connect user_db
CREATE EXTENSION IF NOT EXISTS citext;

-- reservation_db: expiry-worker 읽기 전용 계정
\connect reservation_db
GRANT USAGE ON SCHEMA public TO svc_reservation_ro;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO svc_reservation_ro;
ALTER DEFAULT PRIVILEGES FOR ROLE svc_reservation IN SCHEMA public GRANT SELECT ON TABLES TO svc_reservation_ro;
