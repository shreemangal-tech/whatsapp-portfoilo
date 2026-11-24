-- P0 read-only preflight. Execute using the actual runtime role and record
-- results separately from the migration role. Never enable RLS from this file.
BEGIN READ ONLY;

SELECT current_user AS runtime_role, rol.rolsuper, rol.rolbypassrls,
       rol.rolinherit
FROM pg_roles AS rol
WHERE rol.rolname = current_user;

SELECT ns.nspname AS schema_name, cls.relname AS table_name,
       pg_get_userbyid(cls.relowner) AS table_owner,
       pg_has_role(current_user, cls.relowner, 'MEMBER') AS member_of_owner_role,
       cls.relrowsecurity AS rls_enabled,
       cls.relforcerowsecurity AS rls_forced
FROM pg_class AS cls
JOIN pg_namespace AS ns ON ns.oid = cls.relnamespace
WHERE ns.nspname = current_schema() AND cls.relkind IN ('r', 'p')
  AND cls.relname IN ('clinics', 'whatsapp_connections', 'webhook_events',
    'patients', 'conversations', 'messages', 'portfolio_assistants',
    'portfolio_inquiries', 'portfolio_meetings')
ORDER BY cls.relname;

SELECT schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
FROM pg_policies
WHERE schemaname = current_schema()
ORDER BY tablename, policyname;

SELECT COUNT(*) AS cross_tenant_webhook_connections
FROM webhook_events AS event
JOIN whatsapp_connections AS connection ON connection.id = event.whatsapp_connection_id
WHERE connection.clinic_id <> event.clinic_id;

SELECT COUNT(*) AS cross_tenant_messages
FROM messages AS message
JOIN conversations AS conversation ON conversation.id = message.conversation_id
WHERE conversation.clinic_id <> message.clinic_id;

SELECT COUNT(*) AS cross_tenant_conversations
FROM conversations AS conversation
JOIN patients AS patient ON patient.id = conversation.patient_id
WHERE patient.clinic_id <> conversation.clinic_id;

ROLLBACK;
