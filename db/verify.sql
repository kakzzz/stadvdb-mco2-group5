-- Run on each node after loading to check the data.
USE mco2;

SELECT COUNT(*) AS total_rows,
       MIN(trans_date) AS earliest,
       MAX(trans_date) AS latest
FROM trans;

-- Expected:
--   Node 1: 30444 rows, 1993-01-xx to 1998-12-31
--   Node 2: 11472 rows, 1993 to 1996 only
--   Node 3: 18972 rows, 1997 to 1998 only
-- Node 2 + Node 3 = 11472 + 18972 = 30444 = Node 1
