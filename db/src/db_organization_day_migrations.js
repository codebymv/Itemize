/**
 * One clock for "late": the business's own.
 *
 * The database's date changes at midnight world time, which is 5 PM in Arizona. The
 * zone is the one saved under Settings, Organization. A missing or unknown zone gives
 * NULL. Nobody guesses one here, so each caller says what it does without a zone.
 */
async function runOrganizationDayMigration(pool) {
  await pool.query(`
    CREATE OR REPLACE FUNCTION organization_time_zone(organization INTEGER)
    RETURNS TEXT LANGUAGE plpgsql STABLE AS $zone$
    DECLARE
      saved TEXT;
    BEGIN
      SELECT NULLIF(BTRIM(settings->>'timezone'), '') INTO saved
      FROM organizations WHERE id = organization;
      PERFORM CURRENT_TIMESTAMP AT TIME ZONE saved;
      RETURN saved;
    EXCEPTION WHEN invalid_parameter_value THEN
      RETURN NULL;
    END
    $zone$;

    -- The date on the business's own calendar.
    CREATE OR REPLACE FUNCTION organization_today(
      organization INTEGER, moment TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
    ) RETURNS DATE LANGUAGE sql STABLE AS $today$
      SELECT (moment AT TIME ZONE organization_time_zone(organization))::date
    $today$;

    -- The date a deadline is measured against. Without a saved zone a day only counts as
    -- over once it is over everywhere, in UTC-12 ('Etc/GMT+12') last. So an invoice may
    -- turn late some hours after it did, and never before.
    CREATE OR REPLACE FUNCTION organization_deadline_day(
      organization INTEGER, moment TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
    ) RETURNS DATE LANGUAGE sql STABLE AS $deadline$
      SELECT (moment AT TIME ZONE COALESCE(organization_time_zone(organization), 'Etc/GMT+12'))::date
    $deadline$;

    -- The moment such a day is over.
    CREATE OR REPLACE FUNCTION organization_day_end(organization INTEGER, day DATE)
    RETURNS TIMESTAMPTZ LANGUAGE sql STABLE AS $day_end$
      SELECT (day + 1)::timestamp AT TIME ZONE COALESCE(organization_time_zone(organization), 'Etc/GMT+12')
    $day_end$;
  `);
  return true;
}

module.exports = { runOrganizationDayMigration };
