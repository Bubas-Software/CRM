-- Run in psql while connected to the PostgreSQL maintenance database as an administrator.
-- This creates a database and login dedicated to the Gestivo CRM.
CREATE ROLE gestivo_crm_app LOGIN;
\password gestivo_crm_app
CREATE DATABASE gestivo_crm OWNER gestivo_crm_app ENCODING 'UTF8';
