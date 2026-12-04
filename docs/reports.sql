-- Report queries for Pair A's getReport(name), adapted from the MCO1 reports to the single `trans` table.
-- VYBER is an untranslated Czech cash withdrawal, so it is a DEBIT (MCO1 rule TR-01).
-- Only 'Credit' is positive; 'Debit (Withdrawal)' and 'VYBER' are negative.

-- 1) net-cash-flow  (analog of MCO1 R1; roll-up by year, add QUARTER()/MONTH() to drill down)
SELECT YEAR(trans_date) AS year,
       COUNT(*) AS txn_count,
       SUM(CASE WHEN type = 'Credit' THEN amount ELSE 0 END) AS total_credit,
       SUM(CASE WHEN type <> 'Credit' THEN amount ELSE 0 END) AS total_debit,
       SUM(CASE WHEN type = 'Credit' THEN amount ELSE -amount END) AS net_cash_flow
FROM trans
GROUP BY YEAR(trans_date)
ORDER BY year;

-- 2) top-accounts  (analog of MCO1 R5, without region because only `trans` is used)
SELECT account_id,
       COUNT(*) AS txn_count,
       SUM(CASE WHEN type = 'Credit' THEN amount ELSE -amount END) AS net_cash_flow
FROM trans
GROUP BY account_id
ORDER BY net_cash_flow DESC
LIMIT 10;

-- 3) transaction-mix  (analog of MCO1 R6, one level)
SELECT CASE WHEN type = 'Credit' THEN 'Credit' ELSE 'Debit' END AS type,
       COUNT(*) AS txn_count,
       SUM(amount) AS total_amount,
       ROUND(AVG(amount), 2) AS avg_amount
FROM trans
GROUP BY CASE WHEN type = 'Credit' THEN 'Credit' ELSE 'Debit' END;

-- Indexes (optional with ~30,000 rows; MCO1 showed indexes did nothing on its 682-row loan table.
-- Add them only if a page is slow. A covering index must contain EVERY column the query reads.)
CREATE INDEX idx_trans_account ON trans (account_id);
CREATE INDEX idx_trans_date_cover ON trans (trans_date, type, amount);

-- Merging when Node 1 is down: run the same query on Node 2 and Node 3 and combine.
-- Fragmentation is by YEAR, so an account's rows can sit on BOTH nodes.
--   net-cash-flow and transaction-mix: add counts and sums per group (years never overlap between nodes,
--                                      so net-cash-flow rows can simply be concatenated).
--   top-accounts: do NOT union each node's top 10. Return per-account sums from both nodes,
--                 add them per account_id, then sort and take 10.
