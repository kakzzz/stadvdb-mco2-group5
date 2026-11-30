// router.js: the fragmentation rule. "Which nodes hold this row?"
//
//   Year 1993 to 1996 -> Node 1 + Node 2
//   Year 1997 to 1998 -> Node 1 + Node 3

const SPLIT_YEAR = 1997;

function yearOf(date) {
  return Number(String(date).slice(0, 4));
}

// The fragment node (2 or 3) for a date.
function fragmentFor(date) {
  return yearOf(date) < SPLIT_YEAR ? 2 : 3;
}

// Both copies of a row, always Node 1 first (this is our fixed locking order).
function copiesFor(date) {
  return [1, fragmentFor(date)];
}

// Which fragments a date range touches. Empty from/to means "no limit".
function fragmentsForRange(fromDate, toDate) {
  const from = fromDate ? yearOf(fromDate) : 0;
  const to = toDate ? yearOf(toDate) : 9999;
  const result = [];
  if (from < SPLIT_YEAR) result.push(2);
  if (to >= SPLIT_YEAR) result.push(3);
  return result;
}

module.exports = { SPLIT_YEAR, yearOf, fragmentFor, copiesFor, fragmentsForRange };
