-- Security #4: the send-notifications Edge Function is deployed with
-- --no-verify-jwt, so it now requires an x-cron-secret header matching its
-- CRON_SECRET env var. This reschedules the hourly pg_cron job to send that
-- header, read from Vault at run time so the secret never lives in cron.job.
--
-- Prerequisite (run once, out of band; NOT committed):
--   select vault.create_secret('<secret>', 'send_notifications_cron_secret');
-- and the same value set on the function:
--   supabase secrets set CRON_SECRET=<secret>
--
-- Idempotent: drops any existing job that calls send-notifications, then
-- schedules the replacement.

do $$
declare
  j record;
begin
  for j in select jobid from cron.job where command ilike '%send-notifications%' loop
    perform cron.unschedule(j.jobid);
  end loop;
end $$;

select cron.schedule(
  'send-notifications-hourly',
  '0 * * * *',
  $cron$
  select net.http_post(
    url := 'https://kvclwzunczecwfwozjvu.supabase.co/functions/v1/send-notifications',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (
        select decrypted_secret from vault.decrypted_secrets
        where name = 'send_notifications_cron_secret'
      )
    ),
    body := '{}'::jsonb
  );
  $cron$
);
