-- Undoes 20270103120000_keep_past_season_numbers.sql: a number change reaches every season without a saved number again.
--
-- Season numbers it saved stay: they are what those seasons showed.

drop trigger drivers_keep_past_season_numbers on public.drivers;
drop function private.keep_past_season_numbers();
