-- The hourly send-notifications call was hitting pg_net's default 5 s
-- timeout: the function cold-starts every hour (nothing keeps it warm), and
-- boot + queries + the Expo push call can exceed 5 s. Reschedule the same
-- job with a 30 s timeout (well under the Edge Function wall-clock limit).
--
-- Idempotent: drops any existing job that calls send-notifications, then
-- schedules the replacement. Same secret handling as
-- 20261215120000_send_notifications_cron_secret.sql.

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
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
  $cron$
);
