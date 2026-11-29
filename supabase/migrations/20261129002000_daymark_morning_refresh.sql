CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

-- The two UTC slots cover both eastern offsets. Only the local 06:30 slot sends a request.
SELECT cron.schedule(
    'daymark_morning_edition',
    '30 10,11 * * *',
    $job$
    WITH tick AS (
        SELECT floor(extract(epoch FROM clock_timestamp()))::bigint::text AS seconds
        WHERE extract(hour FROM now() AT TIME ZONE 'America/New_York') = 6
    )
    SELECT net.http_get(
        url := rtrim(config.value, '/') || '/functions/v1/daymark/api/cron/refresh',
        headers := jsonb_build_object(
            'X-Daymark-Cron-Time', tick.seconds,
            'X-Daymark-Cron-Signature', encode(
                extensions.hmac(
                    convert_to('daymark:refresh:' || tick.seconds, 'UTF8'),
                    convert_to(s.decrypted_secret, 'UTF8'),
                    'sha256'
                ),
                'hex'
            )
        ),
        timeout_milliseconds := 130000
    )
    FROM tick
    JOIN daymark.config AS config ON config.key = 'project_url'
    JOIN vault.decrypted_secrets AS s ON s.name = 'daymark_cron'
    $job$
);
