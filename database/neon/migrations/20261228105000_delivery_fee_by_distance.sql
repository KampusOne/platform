-- The delivery fee now follows distance and quantity, between limits that staff
-- set. The saved quote still has to match exactly; only the allowed range is wider.
alter table public.delivery_jobs drop constraint if exists delivery_jobs_campus_fare_check;
alter table public.delivery_jobs add constraint delivery_jobs_campus_fare_check check (
  financial_version is null or (
    fare_kobo is not null and rider_earning_kobo is not null and fare_basis is not null
    and route_distance_metres between 0 and 100000
    and (
      (financial_version = 'CAMPUS_FARE_V1' and fare_kobo = least(45000, 30000 + ceil(greatest(0, route_distance_metres - 1000)::numeric / 1000)::integer * 5000) and rider_earning_kobo = fare_kobo * 9 / 10)
      or (financial_version = 'CAMPUS_FARE_V2' and fare_kobo = least(50000, 30000 + ceil(greatest(0, route_distance_metres - 1000)::numeric / 1000)::integer * 5000) and rider_earning_kobo = fare_kobo)
      or (financial_version = 'CAMPUS_FARE_V3' and fare_kobo between 50000 and 500000 and fare_kobo % 5000 = 0 and rider_earning_kobo = fare_kobo)
    )
  )
);
