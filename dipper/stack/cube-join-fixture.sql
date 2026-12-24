-- Neither code is unique alone. The last two pairs would collide if joined with a pipe.
create table lake.marts.join_services as
select *, nullif(service_code, 'express') as nullable_service_code,
  case id when 1 then '1' when 2 then '01' else cast(id as varchar) end as mixed_code
from (values
  (1, 'east', 'ground', 'East ground'),
  (2, 'east', 'express', 'East express'),
  (3, 'west', 'ground', 'West ground'),
  (4, 'east|ground', 'express', 'Partner express'),
  (5, 'east', 'ground|express', 'Special ground')
) as services(id, region_code, service_code, label);

create table lake.marts.join_shipments as
select *, case when id in (1, 2) then 1 else id end as mixed_code from (values
  (1, 'east', 'ground', 10),
  (2, 'east', 'ground', 15),
  (3, 'west', 'ground', 13),
  (4, 'east', 'express', 7),
  (5, 'east|ground', 'express', 3),
  (6, 'east', 'ground|express', 2),
  (7, 'south', 'ground', 5)
) as shipments(id, region_code, service_code, amount);

create table lake.marts.join_regions as
select * from (values
  (1, 'east', 'East'),
  (2, 'west', 'West'),
  (3, 'east|ground', 'Partner')
) as regions(id, region_code, region_name);
